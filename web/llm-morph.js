// AGY Pulse — Minimalist 1:1 Sculptural 3D Dot-Matrix Morphing Renderer for LLM ENGINE

const PARTICLE_COUNT = 960;
const FRAME_COUNT = 430;
const CORE_COUNT = 465;
const HALO_COUNT = PARTICLE_COUNT - FRAME_COUNT - CORE_COUNT; // 65

const DEBOUNCE_MS = 85;
const DEEP_THINK_THRESHOLD_MS = 3200;
const DEEP_EVOLVE_DURATION_MS = 540;
const REGROUP_DURATION_MS = 240;
const REGROUP_HOLD_MS = 65;
const EXPAND_DURATION_MS = 460;
const SECOND_EXPAND_DURATION_MS = 430;
const TOOL_SWITCH_DURATION_MS = 420;
const COLLAPSE_DURATION_MS = 380;

function isToolShape(id) {
  return (
    id === "tool_shell" ||
    id === "tool_fs" ||
    id === "tool_web" ||
    id === "tool_agent" ||
    id === "tool_mcp"
  );
}

// ---------------------------------------------------------------------------
// High-Density Sculptural Dot-Matrix Bitmaps (1:1 Emblems)
// ---------------------------------------------------------------------------
const GLYPH_TERMINAL = [
  "##..........",
  ".##.........",
  "..##........",
  "...##.......",
  "..##........",
  ".##.........",
  "##...######.",
  ".....######.",
];

const GLYPH_BANG = [
  ".###.",
  ".###.",
  ".###.",
  ".###.",
  ".###.",
  ".###.",
  "..#..",
  ".....",
  ".###.",
  ".###.",
];

const GLYPH_QUESTION = [
  "..#####..",
  ".#######.",
  "##.....##",
  "##.....##",
  "......##.",
  "....###..",
  "...###...",
  "...##....",
  ".........",
  "...###...",
  "...###...",
];

const GLYPH_CHECK = [
  ".........##",
  "........###",
  ".......###.",
  "##....###..",
  "###..###...",
  ".######....",
  "..####.....",
  "...##......",
];

const GLYPH_CROSS = [
  "##.....##",
  "###...###",
  ".###.###.",
  "..#####..",
  "...###...",
  "..#####..",
  ".###.###.",
  "###...###",
  "##.....##",
];

const GLYPH_BIDIR = [
  ".......##..",
  "........##.",
  "##########.",
  "........##.",
  ".......##..",
  "...........",
  "..##.......",
  ".##........",
  ".##########",
  ".##........",
  "..##.......",
];

function hash01(i, salt = 1) {
  const x = Math.sin((i + 1) * 12.9898 + salt * 78.233) * 43758.5453;
  return x - Math.floor(x);
}

// ---------------------------------------------------------------------------
// Frame, Core & Halo Samplers (strictly |x|, |y| <= 0.94 * sphereR for core)
// ---------------------------------------------------------------------------
function buildTightHalo(count, baseR, spreadR, salt = 19) {
  const golden = Math.PI * (3 - Math.sqrt(5));
  const halo = [];
  for (let i = 0; i < count; i++) {
    const y0 = 1 - ((i + 0.5) / Math.max(1, count)) * 2;
    const r0 = Math.sqrt(Math.max(0, 1 - y0 * y0));
    const theta = golden * (i * 3 + 11);
    const rad = baseR + hash01(i, salt) * spreadR;
    halo.push({
      x: Math.cos(theta) * r0 * rad,
      y: y0 * rad,
      z: (Math.sin(theta) * r0 * rad) * 0.85,
      role: 2,
      dotSlot: 0,
      rowIdx: -1,
    });
  }
  return halo;
}

function buildSphereTargets() {
  const golden = Math.PI * (3 - Math.sqrt(5));
  const allShell = [];

  // 770 outer Fibonacci shell points (R ≈ 0.94)
  const shellCount = 770;
  for (let i = 0; i < shellCount; i++) {
    const y0 = 1 - (i / (shellCount - 1)) * 2;
    const r0 = Math.sqrt(Math.max(0, 1 - y0 * y0));
    const theta = golden * i;
    const rad = 0.91 + hash01(i, 3) * 0.04;
    allShell.push({
      x: Math.cos(theta) * r0 * rad,
      y: y0 * rad,
      z: Math.sin(theta) * r0 * rad,
      role: 0,
      dotSlot: 0,
      rowIdx: -1,
    });
  }

  // Partition outer shell points with largest XY radius into FRAME band so they morph
  // smoothly into the 2D circular/rounded-square frame without chaotic crossing
  allShell.sort((a, b) => Math.hypot(b.x, b.y) - Math.hypot(a.x, a.y));
  const frame = allShell.slice(0, FRAME_COUNT);
  frame.sort((a, b) => Math.atan2(a.y, a.x) - Math.atan2(b.y, b.x));

  const core = allShell.slice(FRAME_COUNT);
  // Add 125 inner depth core points (770 + 125 = 895 = FRAME_COUNT + CORE_COUNT)
  const innerCount = CORE_COUNT - core.length;
  for (let i = 0; i < innerCount; i++) {
    const y0 = 1 - ((i + 0.5) / innerCount) * 2;
    const r0 = Math.sqrt(Math.max(0, 1 - y0 * y0));
    const theta = golden * (i + 13);
    const rad = 0.42 + hash01(i, 7) * 0.30;
    core.push({
      x: Math.cos(theta) * r0 * rad,
      y: y0 * rad,
      z: Math.sin(theta) * r0 * rad,
      role: 1,
      dotSlot: 0,
      rowIdx: -1,
    });
  }
  core.sort((a, b) => a.x * 0.9 + a.y * 0.1 - (b.x * 0.9 + b.y * 0.1));

  const halo = buildTightHalo(HALO_COUNT, 1.03, 0.06, 17);
  return {
    id: "sphere",
    isEmblem: false,
    pts: frame.concat(core, halo),
  };
}

function buildCircularFrame(count, radius = 0.90, innerRingRatio = 0) {
  const pts = [];
  const outerCount = innerRingRatio > 0 ? Math.floor(count * 0.78) : count;
  const innerCount = count - outerCount;
  const zLayers = [-0.10, 0, 0.10];

  for (let i = 0; i < outerCount; i++) {
    const layer = i % zLayers.length;
    const idxInLayer = Math.floor(i / zLayers.length);
    const countInLayer = Math.ceil(outerCount / zLayers.length);
    const a = (idxInLayer / countInLayer) * Math.PI * 2 + layer * 0.028;
    const rJit = radius + (layer === 1 ? 0.014 : -0.008);
    pts.push({
      x: Math.cos(a) * rJit,
      y: Math.sin(a) * rJit,
      z: zLayers[layer],
      role: 0,
      dotSlot: 0,
      rowIdx: -1,
    });
  }

  if (innerCount > 0) {
    const rIn = radius * innerRingRatio;
    for (let i = 0; i < innerCount; i++) {
      const a = (i / innerCount) * Math.PI * 2;
      pts.push({
        x: Math.cos(a) * rIn,
        y: Math.sin(a) * rIn,
        z: (i % 2 === 0 ? 0.045 : -0.045),
        role: 0,
        dotSlot: 0,
        rowIdx: -1,
      });
    }
  }

  pts.sort((a, b) => Math.atan2(a.y, a.x) - Math.atan2(b.y, b.x));
  return pts;
}

function sampleRoundedSquarePerimeter(u, halfSize, cornerR) {
  const straight = (halfSize - cornerR) * 2;
  const arc = (Math.PI * 0.5) * cornerR;
  const perim = straight * 4 + arc * 4;
  let d = ((u % 1) + 1) % 1 * perim;
  const c = halfSize - cornerR;

  // Top edge (left -> right)
  if (d < straight) return { x: -c + d, y: -halfSize };
  d -= straight;
  // Top-right corner
  if (d < arc) {
    const a = -Math.PI * 0.5 + (d / arc) * (Math.PI * 0.5);
    return { x: c + Math.cos(a) * cornerR, y: -c + Math.sin(a) * cornerR };
  }
  d -= arc;
  // Right edge (top -> bottom)
  if (d < straight) return { x: halfSize, y: -c + d };
  d -= straight;
  // Bottom-right corner
  if (d < arc) {
    const a = (d / arc) * (Math.PI * 0.5);
    return { x: c + Math.cos(a) * cornerR, y: c + Math.sin(a) * cornerR };
  }
  d -= arc;
  // Bottom edge (right -> left)
  if (d < straight) return { x: c - d, y: halfSize };
  d -= straight;
  // Bottom-left corner
  if (d < arc) {
    const a = Math.PI * 0.5 + (d / arc) * (Math.PI * 0.5);
    return { x: -c + Math.cos(a) * cornerR, y: c + Math.sin(a) * cornerR };
  }
  d -= arc;
  // Left edge (bottom -> top)
  if (d < straight) return { x: -halfSize, y: c - d };
  d -= straight;
  // Top-left corner
  const a = Math.PI + (d / arc) * (Math.PI * 0.5);
  return { x: -c + Math.cos(a) * cornerR, y: -c + Math.sin(a) * cornerR };
}

function buildRoundedSquareFrame(count, halfSize = 0.80, cornerR = 0.18) {
  const pts = [];
  const zLayers = [-0.11, 0, 0.11];
  for (let i = 0; i < count; i++) {
    const layer = i % zLayers.length;
    const idxInLayer = Math.floor(i / zLayers.length);
    const countInLayer = Math.ceil(count / zLayers.length);
    const u = idxInLayer / countInLayer + layer * 0.004;
    const p = sampleRoundedSquarePerimeter(u, halfSize, cornerR);
    pts.push({
      x: p.x,
      y: p.y,
      z: zLayers[layer],
      role: 0,
      dotSlot: 0,
      rowIdx: -1,
    });
  }
  pts.sort((a, b) => Math.atan2(a.y, a.x) - Math.atan2(b.y, b.x));
  return pts;
}

function buildThinkingDotsCore(count) {
  const golden = Math.PI * (3 - Math.sqrt(5));
  const centers = [-0.44, 0, 0.44];
  const rBall = 0.145;
  const pts = [];
  const perBall = Math.floor(count / 3);

  for (let b = 0; b < 3; b++) {
    const cx = centers[b];
    const n = b === 2 ? count - perBall * 2 : perBall;
    for (let i = 0; i < n; i++) {
      const y0 = 1 - ((i + 0.5) / n) * 2;
      const r0 = Math.sqrt(Math.max(0, 1 - y0 * y0));
      const theta = golden * (i + b * 7);
      const layerRad = i % 5 === 0 ? rBall * 0.62 : rBall;
      pts.push({
        x: cx + Math.cos(theta) * r0 * layerRad,
        y: y0 * layerRad,
        z: Math.sin(theta) * r0 * layerRad,
        role: 1,
        dotSlot: b + 1,
        rowIdx: -1,
      });
    }
  }

  pts.sort((a, b) => a.x * 0.9 + a.y * 0.1 - (b.x * 0.9 + b.y * 0.1));
  return pts;
}

function buildBitmapCore(rows, targetCount, maxHalfW, maxHalfH, dotSlotFn = null) {
  const h = rows.length;
  const w = rows[0].length;
  const cells = [];

  for (let r = 0; r < h; r++) {
    const line = rows[r];
    for (let c = 0; c < w; c++) {
      if (line[c] === "#") {
        cells.push({
          col: c,
          row: r,
          dotSlot: dotSlotFn ? dotSlotFn(c, r) : 0,
        });
      }
    }
  }

  const pitchX = (maxHalfW * 2) / Math.max(1, w - 1);
  const pitchY = (maxHalfH * 2) / Math.max(1, h - 1);
  const pitch = Math.min(pitchX, pitchY);
  const cx = (w - 1) * 0.5;
  const cy = (h - 1) * 0.5;

  const zPlanes = [-0.09, -0.03, 0.03, 0.09];
  const raw = [];
  const totalSlots = Math.max(cells.length, targetCount);

  for (let i = 0; i < totalSlots; i++) {
    const cell = cells[i % cells.length];
    const pass = Math.floor(i / cells.length);
    const z = zPlanes[pass % zPlanes.length];
    const jAmp = pass >= zPlanes.length ? pitch * 0.18 : pitch * 0.08;
    const jx = (hash01(i * 7 + cell.col, 31) - 0.5) * jAmp;
    const jy = (hash01(i * 7 + cell.row, 43) - 0.5) * jAmp;
    raw.push({
      x: (cell.col - cx) * pitch + jx,
      y: (cell.row - cy) * pitch + jy,
      z,
      role: 1,
      dotSlot: cell.dotSlot,
      rowIdx: cell.row,
    });
  }

  // Uniformly trim if cells.length > targetCount
  const pts = [];
  if (raw.length === targetCount) {
    for (let i = 0; i < targetCount; i++) pts.push(raw[i]);
  } else {
    for (let i = 0; i < targetCount; i++) {
      const idx = Math.floor((i * raw.length) / targetCount);
      pts.push(raw[idx]);
    }
  }

  pts.sort((a, b) => a.x * 0.9 + a.y * 0.1 - (b.x * 0.9 + b.y * 0.1));
  return pts;
}

function buildInfinityLoopTargets() {
  const sampleFrame = (t, phi, rFrac) => {
    const st = Math.sin(t);
    const ct = Math.cos(t);
    const x0 = 0.89 * st;
    const y0 = 1.24 * st * ct;
    const z0 = 0.26 * ct;

    const dx = 0.89 * ct;
    const dy = 1.24 * Math.cos(2 * t);
    const dz = -0.26 * st;
    const tLen = Math.hypot(dx, dy, dz) || 1;
    const tx = dx / tLen;
    const ty = dy / tLen;
    const tz = dz / tLen;

    const rx = 0;
    const ry = Math.abs(tz) > 0.9 ? 1 : 0;
    const rz = Math.abs(tz) > 0.9 ? 0 : 1;

    // N = normalize(T x ref)
    let nx = ty * rz - tz * ry;
    let ny = tz * rx - tx * rz;
    let nz = tx * ry - ty * rx;
    const nLen = Math.hypot(nx, ny, nz) || 1;
    nx /= nLen;
    ny /= nLen;
    nz /= nLen;

    // B = T x N
    const bx = ty * nz - tz * ny;
    const by = tz * nx - tx * nz;
    const bz = tx * ny - ty * nx;

    const tubeR = (0.074 + 0.024 * Math.abs(st)) * rFrac;
    const cp = Math.cos(phi);
    const sp = Math.sin(phi);
    return {
      x: x0 + (cp * nx + sp * bx) * tubeR,
      y: y0 + (cp * ny + sp * by) * tubeR,
      z: z0 + (cp * nz + sp * bz) * tubeR,
    };
  };

  // All 895 active particles form a fuller, unframed sculptural 3D ∞ ribbon
  const frame = [];
  for (let i = 0; i < FRAME_COUNT; i++) {
    const u = i / FRAME_COUNT;
    const t = u * Math.PI * 2;
    const phi = i * 2.39996 + t * 3.0;
    const p = sampleFrame(t, phi, 1.0);
    frame.push({
      x: p.x,
      y: p.y,
      z: p.z,
      role: 0,
      dotSlot: 0,
      rowIdx: -1,
      curveU: u,
    });
  }
  frame.sort((a, b) => Math.atan2(a.y, a.x) - Math.atan2(b.y, b.x));

  const core = [];
  for (let i = 0; i < CORE_COUNT; i++) {
    const u = i / CORE_COUNT;
    const t = u * Math.PI * 2;
    const phi = hash01(i, 61) * Math.PI * 2;
    const rFrac = Math.sqrt(hash01(i, 67)) * 0.64;
    const p = sampleFrame(t, phi, rFrac);
    core.push({
      x: p.x,
      y: p.y,
      z: p.z,
      role: 1,
      dotSlot: 0,
      rowIdx: -1,
      curveU: u,
    });
  }
  core.sort((a, b) => a.x * 0.9 + a.y * 0.1 - (b.x * 0.9 + b.y * 0.1));

  return {
    id: "thinking_deep",
    isEmblem: true,
    pts: frame.concat(core, buildTightHalo(HALO_COUNT, 1.03, 0.06, 59)),
  };
}

function samplePolylineSegments(segments, count, zLayers, extraFn = null) {
  const lengths = segments.map(([a, b]) => Math.hypot(b.x - a.x, b.y - a.y));
  const totalLen = lengths.reduce((sum, l) => sum + l, 0) || 1;
  const pts = [];

  for (let i = 0; i < count; i++) {
    const layer = i % zLayers.length;
    const idxInLayer = Math.floor(i / zLayers.length);
    const countInLayer = Math.ceil(count / zLayers.length);
    let d = ((idxInLayer / Math.max(1, countInLayer)) + layer * 0.005) % 1 * totalLen;

    let segIdx = 0;
    while (segIdx < lengths.length - 1 && d > lengths[segIdx]) {
      d -= lengths[segIdx];
      segIdx++;
    }
    const segLen = lengths[segIdx] || 1;
    const frac = Math.max(0, Math.min(1, d / segLen));
    const [p0, p1] = segments[segIdx];
    const x = p0.x + (p1.x - p0.x) * frac;
    const y = p0.y + (p1.y - p0.y) * frac;
    const pt = {
      x,
      y,
      z: zLayers[layer],
      role: 0,
      dotSlot: 0,
      rowIdx: -1,
      curveU: idxInLayer / Math.max(1, countInLayer),
    };
    if (extraFn) extraFn(pt, segIdx, frac);
    pts.push(pt);
  }
  pts.sort((a, b) => Math.atan2(a.y, a.x) - Math.atan2(b.y, b.x));
  return pts;
}

function buildFsDocTargets() {
  const W = 0.56;
  const H = 0.72;
  const F = 0.26;
  const segs = [
    [{ x: -W, y: -H }, { x: W - F, y: -H }],
    [{ x: W - F, y: -H }, { x: W, y: -H + F }],
    [{ x: W, y: -H + F }, { x: W, y: H }],
    [{ x: W, y: H }, { x: -W, y: H }],
    [{ x: -W, y: H }, { x: -W, y: -H }],
    // Inner folded corner crease
    [{ x: W - F, y: -H }, { x: W - F, y: -H + F }],
    [{ x: W - F, y: -H + F }, { x: W, y: -H + F }],
  ];
  const frame = samplePolylineSegments(segs, FRAME_COUNT, [-0.10, 0, 0.10]);

  // 4 horizontal 3D code-line bars inside the folded document
  const lines = [
    { x0: -0.38, x1: 0.08, y: -0.34, row: 0 },
    { x0: -0.38, x1: 0.38, y: -0.11, row: 1 },
    { x0: -0.38, x1: 0.38, y: 0.12, row: 2 },
    { x0: -0.38, x1: 0.26, y: 0.35, row: 3 },
  ];
  const zPlanes = [-0.07, 0, 0.07];
  const core = [];
  const totalWidth = lines.reduce((sum, l) => sum + (l.x1 - l.x0), 0);
  let placed = 0;

  for (let li = 0; li < lines.length; li++) {
    const ln = lines[li];
    const lineCount =
      li === lines.length - 1
        ? CORE_COUNT - placed
        : Math.round((CORE_COUNT * (ln.x1 - ln.x0)) / totalWidth);
    placed += lineCount;

    for (let i = 0; i < lineCount; i++) {
      const zIdx = i % zPlanes.length;
      const idxInZ = Math.floor(i / zPlanes.length);
      const nInZ = Math.ceil(lineCount / zPlanes.length);
      const t = nInZ > 1 ? idxInZ / (nInZ - 1) : 0.5;
      const dy = (idxInZ % 2 === 0 ? -1 : 1) * 0.022;
      core.push({
        x: ln.x0 + (ln.x1 - ln.x0) * t,
        y: ln.y + dy,
        z: zPlanes[zIdx],
        role: 1,
        dotSlot: 0,
        rowIdx: ln.row,
        curveU: t,
      });
    }
  }
  core.sort((a, b) => a.x * 0.9 + a.y * 0.1 - (b.x * 0.9 + b.y * 0.1));

  return {
    id: "tool_fs",
    isEmblem: true,
    pts: frame.concat(core, buildTightHalo(HALO_COUNT, 1.01, 0.06, 61)),
  };
}

function buildWebGlobeTargets() {
  const R = 0.88;
  const latDegs = [0, 34, -34, 64, -64];
  const latWeights = latDegs.map((deg) => Math.cos((deg * Math.PI) / 180));
  const wSum = latWeights.reduce((a, b) => a + b, 0);

  const frame = [];
  let framePlaced = 0;
  for (let li = 0; li < latDegs.length; li++) {
    const lat = (latDegs[li] * Math.PI) / 180;
    const count =
      li === latDegs.length - 1
        ? FRAME_COUNT - framePlaced
        : Math.round((FRAME_COUNT * latWeights[li]) / wSum);
    framePlaced += count;

    const ringR = Math.cos(lat) * R;
    const y = Math.sin(lat) * R;
    for (let i = 0; i < count; i++) {
      const u = i / Math.max(1, count);
      const lon = u * Math.PI * 2;
      frame.push({
        x: Math.cos(lon) * ringR,
        y,
        z: Math.sin(lon) * ringR,
        role: 0,
        dotSlot: li + 1,
        rowIdx: -1,
        curveU: u,
      });
    }
  }
  frame.sort((a, b) => Math.atan2(a.y, a.x) - Math.atan2(b.y, b.x));

  // 4 full 3D meridian great circles
  const meridians = [0, Math.PI / 4, Math.PI / 2, (3 * Math.PI) / 4];
  const core = [];
  const perMer = Math.floor(CORE_COUNT / meridians.length);
  for (let mi = 0; mi < meridians.length; mi++) {
    const lon = meridians[mi];
    const cl = Math.cos(lon);
    const sl = Math.sin(lon);
    const count = mi === meridians.length - 1 ? CORE_COUNT - perMer * (meridians.length - 1) : perMer;
    for (let i = 0; i < count; i++) {
      const u = i / Math.max(1, count);
      const t = u * Math.PI * 2;
      const horiz = Math.cos(t) * R;
      core.push({
        x: horiz * cl,
        y: Math.sin(t) * R,
        z: horiz * sl,
        role: 1,
        dotSlot: mi + 1,
        rowIdx: -1,
        curveU: u,
      });
    }
  }
  core.sort((a, b) => a.x * 0.9 + a.y * 0.1 - (b.x * 0.9 + b.y * 0.1));

  return {
    id: "tool_web",
    isEmblem: true,
    pts: frame.concat(core, buildTightHalo(HALO_COUNT, 1.02, 0.06, 71)),
  };
}

function buildAgentSwarmTargets() {
  const golden = Math.PI * (3 - Math.sqrt(5));
  const orbR = 0.72;
  const trackCount = 235;
  const beamPer = 65; // 3 * 65 = 195 -> 235 + 195 = 430 = FRAME_COUNT

  const frame = [];
  for (let i = 0; i < trackCount; i++) {
    const u = i / trackCount;
    const a = u * Math.PI * 2;
    const yOff = i % 2 === 0 ? 0.025 : -0.025;
    frame.push({
      x: Math.cos(a) * orbR,
      y: yOff,
      z: Math.sin(a) * orbR,
      role: 0,
      dotSlot: 0,
      rowIdx: -1,
      curveU: u,
    });
  }
  for (let b = 0; b < 3; b++) {
    const a = (b * Math.PI * 2) / 3;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    for (let i = 0; i < beamPer; i++) {
      const f = i / Math.max(1, beamPer - 1);
      const r = 0.31 + f * 0.27;
      frame.push({
        x: ca * r,
        y: (i % 2 === 0 ? 1 : -1) * 0.015,
        z: sa * r,
        role: 0,
        dotSlot: b + 1,
        rowIdx: -1,
        curveU: f,
      });
    }
  }
  frame.sort((a, b) => Math.atan2(a.y, a.x) - Math.atan2(b.y, b.x));

  const core = [];
  // Central hub Fibonacci sphere (225 pts)
  const hubCount = 225;
  const hubR = 0.29;
  for (let i = 0; i < hubCount; i++) {
    const y0 = 1 - ((i + 0.5) / hubCount) * 2;
    const r0 = Math.sqrt(Math.max(0, 1 - y0 * y0));
    const th = golden * i;
    const rad = i % 5 === 0 ? hubR * 0.62 : hubR;
    core.push({
      x: Math.cos(th) * r0 * rad,
      y: y0 * rad,
      z: Math.sin(th) * r0 * rad,
      role: 1,
      dotSlot: 0,
      rowIdx: -1,
      curveU: 0,
    });
  }
  // 3 satellite Fibonacci mini-spheres (80 pts each)
  const satCount = 80;
  const satR = 0.14;
  for (let s = 0; s < 3; s++) {
    const a = (s * Math.PI * 2) / 3;
    const cx = Math.cos(a) * orbR;
    const cz = Math.sin(a) * orbR;
    for (let i = 0; i < satCount; i++) {
      const y0 = 1 - ((i + 0.5) / satCount) * 2;
      const r0 = Math.sqrt(Math.max(0, 1 - y0 * y0));
      const th = golden * (i + s * 9);
      const rad = i % 5 === 0 ? satR * 0.62 : satR;
      core.push({
        x: cx + Math.cos(th) * r0 * rad,
        y: y0 * rad,
        z: cz + Math.sin(th) * r0 * rad,
        role: 1,
        dotSlot: s + 1,
        rowIdx: -1,
        curveU: 1,
      });
    }
  }
  core.sort((a, b) => a.x * 0.9 + a.y * 0.1 - (b.x * 0.9 + b.y * 0.1));

  return {
    id: "tool_agent",
    isEmblem: true,
    pts: frame.concat(core, buildTightHalo(HALO_COUNT, 1.02, 0.06, 79)),
  };
}

function buildMcpHexTargets() {
  const R = 0.88;
  const verts = [];
  for (let k = 0; k < 6; k++) {
    const a = -Math.PI * 0.5 + (k * Math.PI) / 3;
    verts.push({ x: Math.cos(a) * R, y: Math.sin(a) * R });
  }
  const segs = [];
  for (let k = 0; k < 6; k++) {
    segs.push([verts[k], verts[(k + 1) % 6]]);
  }
  const frame = samplePolylineSegments(segs, FRAME_COUNT, [-0.11, 0, 0.11]);
  const core = buildBitmapCore(GLYPH_BIDIR, CORE_COUNT, 0.44, 0.42, (_c, r) => (r <= 4 ? 1 : 2));
  return {
    id: "tool_mcp",
    isEmblem: true,
    pts: frame.concat(core, buildTightHalo(HALO_COUNT, 1.02, 0.06, 89)),
  };
}

function buildShape(id) {
  switch (id) {
    case "sphere":
      return buildSphereTargets();
    case "thinking":
      return {
        id,
        isEmblem: true,
        pts: buildCircularFrame(FRAME_COUNT, 0.90, 0.855).concat(
          buildThinkingDotsCore(CORE_COUNT),
          buildTightHalo(HALO_COUNT, 1.02, 0.06, 23)
        ),
      };
    case "thinking_deep":
      return buildInfinityLoopTargets();
    case "tool_shell":
      return {
        id,
        isEmblem: true,
        pts: buildRoundedSquareFrame(FRAME_COUNT, 0.80, 0.18).concat(
          buildBitmapCore(GLYPH_TERMINAL, CORE_COUNT, 0.50, 0.34, (c) => (c >= 5 ? 4 : 0)),
          buildTightHalo(HALO_COUNT, 1.02, 0.06, 29)
        ),
      };
    case "tool_fs":
      return buildFsDocTargets();
    case "tool_web":
      return buildWebGlobeTargets();
    case "tool_agent":
      return buildAgentSwarmTargets();
    case "tool_mcp":
      return buildMcpHexTargets();
    case "approve":
      return {
        id,
        isEmblem: true,
        pts: buildRoundedSquareFrame(FRAME_COUNT, 0.80, 0.18).concat(
          buildBitmapCore(GLYPH_BANG, CORE_COUNT, 0.22, 0.44),
          buildTightHalo(HALO_COUNT, 1.02, 0.06, 37)
        ),
      };
    case "input":
    case "waiting":
      return {
        id,
        isEmblem: true,
        pts: buildCircularFrame(FRAME_COUNT, 0.90, 0).concat(
          buildBitmapCore(GLYPH_QUESTION, CORE_COUNT, 0.36, 0.46),
          buildTightHalo(HALO_COUNT, 1.02, 0.06, 41)
        ),
      };
    case "done":
      return {
        id,
        isEmblem: true,
        pts: buildCircularFrame(FRAME_COUNT, 0.90, 0).concat(
          buildBitmapCore(GLYPH_CHECK, CORE_COUNT, 0.44, 0.32),
          buildTightHalo(HALO_COUNT, 1.02, 0.06, 47)
        ),
      };
    case "error":
      return {
        id,
        isEmblem: true,
        pts: buildRoundedSquareFrame(FRAME_COUNT, 0.80, 0.18).concat(
          buildBitmapCore(GLYPH_CROSS, CORE_COUNT, 0.38, 0.38),
          buildTightHalo(HALO_COUNT, 1.02, 0.06, 53)
        ),
      };
    default:
      return buildSphereTargets();
  }
}

const SHAPE_CACHE = Object.create(null);
function getShape(id) {
  if (!SHAPE_CACHE[id]) {
    SHAPE_CACHE[id] = buildShape(id);
  }
  return SHAPE_CACHE[id];
}

// Pre-warm common shapes
getShape("sphere");
getShape("thinking");
getShape("thinking_deep");
getShape("tool_shell");
getShape("tool_fs");
getShape("tool_web");
getShape("tool_agent");
getShape("tool_mcp");

// ---------------------------------------------------------------------------
// State Machine & Particle Buffers
// ---------------------------------------------------------------------------
const mState = {
  initialized: false,
  currentShape: "sphere",
  targetShape: "sphere",
  pendingShape: null,
  pendingSince: 0,
  queuedShape: null,
  thinkingStartedAt: 0,
  stage: "idle", // "idle" | "morph" | "hold"
  stageStart: 0,
  stageDuration: 0,
  holdDuration: 0,
  swirlPower: 0.52,
  fromIsEmblem: false,
  toIsEmblem: false,
  camBlend: 0, // 0 = sphere orbit, 1 = front-facing emblem + relative drag
  dragBaseY: 0,
  dragBaseX: 0,
  regroupWave: { active: false, start: 0, duration: 520, kind: "regroup" },
  lastDoneWaveShape: "",

  fromX: new Float32Array(PARTICLE_COUNT),
  fromY: new Float32Array(PARTICLE_COUNT),
  fromZ: new Float32Array(PARTICLE_COUNT),
  posX: new Float32Array(PARTICLE_COUNT),
  posY: new Float32Array(PARTICLE_COUNT),
  posZ: new Float32Array(PARTICLE_COUNT),
  toX: new Float32Array(PARTICLE_COUNT),
  toY: new Float32Array(PARTICLE_COUNT),
  toZ: new Float32Array(PARTICLE_COUNT),

  pStagger: new Float32Array(PARTICLE_COUNT),
  pSwirlSign: new Float32Array(PARTICLE_COUNT),
  pSize: new Float32Array(PARTICLE_COUNT),
  pSeed: new Float32Array(PARTICLE_COUNT),
  pCurveU: new Float32Array(PARTICLE_COUNT),
  pRole: new Uint8Array(PARTICLE_COUNT), // 0 = frame, 1 = core, 2 = halo
  pDotSlot: new Uint8Array(PARTICLE_COUNT), // 1..3 = thinking balls, 4 = terminal cursor _
  pRowIdx: new Int8Array(PARTICLE_COUNT),
  pFromRole: new Uint8Array(PARTICLE_COUNT),
  pToRole: new Uint8Array(PARTICLE_COUNT),
};

function initParticles() {
  const sphere = getShape("sphere");
  for (let i = 0; i < PARTICLE_COUNT; i++) {
    const p = sphere.pts[i];
    mState.fromX[i] = p.x;
    mState.fromY[i] = p.y;
    mState.fromZ[i] = p.z;
    mState.posX[i] = p.x;
    mState.posY[i] = p.y;
    mState.posZ[i] = p.z;
    mState.toX[i] = p.x;
    mState.toY[i] = p.y;
    mState.toZ[i] = p.z;

    mState.pSeed[i] = (i * 0.6180339) % 1;
    mState.pCurveU[i] = 0;
    mState.pSize[i] = p.role === 2 ? 0.9 + hash01(i, 83) * 0.35 : 1.55 + hash01(i, 83) * 0.72;
    mState.pSwirlSign[i] = hash01(i, 97) > 0.5 ? 1 : -1;
    mState.pRole[i] = p.role;
    mState.pFromRole[i] = p.role;
    mState.pToRole[i] = p.role;
    mState.pDotSlot[i] = 0;
    mState.pRowIdx[i] = -1;
  }
  mState.initialized = true;
  mState.currentShape = "sphere";
  mState.targetShape = "sphere";
  mState.pendingShape = null;
  mState.queuedShape = null;
  mState.thinkingStartedAt = 0;
  mState.stage = "idle";
  mState.fromIsEmblem = false;
  mState.toIsEmblem = false;
  mState.camBlend = 0;
  mState.regroupWave.active = false;
  mState.lastDoneWaveShape = "";
}

export function resetMorphMatrixState() {
  mState.initialized = false;
  mState.thinkingStartedAt = 0;
}

function beginMorphStage(destId, now, duration, swirlPower, drag3D) {
  const dest = getShape(destId);
  mState.fromIsEmblem = mState.targetShape !== "sphere";
  mState.toIsEmblem = destId !== "sphere";

  for (let i = 0; i < PARTICLE_COUNT; i++) {
    mState.fromX[i] = mState.posX[i];
    mState.fromY[i] = mState.posY[i];
    mState.fromZ[i] = mState.posZ[i];
    mState.pFromRole[i] = mState.pRole[i];

    const tp = dest.pts[i];
    mState.toX[i] = tp.x;
    mState.toY[i] = tp.y;
    mState.toZ[i] = tp.z;
    mState.pToRole[i] = tp.role;
    mState.pDotSlot[i] = tp.dotSlot;
    mState.pRowIdx[i] = tp.rowIdx;
    mState.pCurveU[i] = tp.curveU || 0;

    // Slight staggered launch within frame and core bands for liquid precision
    const bandBias = tp.role === 0 ? (i / FRAME_COUNT) * 0.55 : ((i - FRAME_COUNT) / CORE_COUNT) * 0.65;
    const jitter = hash01(i, 109) * 0.35;
    mState.pStagger[i] = (bandBias + jitter) * Math.min(0.22, 96 / Math.max(180, duration));
  }

  if (destId !== "sphere" && mState.currentShape === "sphere") {
    mState.dragBaseY = drag3D.rotY;
    mState.dragBaseX = drag3D.rotX;
  }

  mState.targetShape = destId;
  mState.stage = "morph";
  mState.stageStart = now;
  mState.stageDuration = duration;
  mState.swirlPower = swirlPower;
}

function mapToolCategoryToShape(category) {
  switch (category) {
    case "FS":
      return "tool_fs";
    case "WEB":
      return "tool_web";
    case "SUBAGENT":
      return "tool_agent";
    case "MCP":
      return "tool_mcp";
    case "SHELL":
    default:
      return "tool_shell";
  }
}

function resolveDesiredShape(env, isThinking, now) {
  const tr = env.morphTransient;
  if (tr && tr.kind === "error" && now < tr.until) {
    mState.thinkingStartedAt = 0;
    return "error";
  }

  if (env.liveState === "waiting_user") {
    mState.thinkingStartedAt = 0;
    if (env.waitingReason === "approval") return "approve";
    if (env.waitingReason === "question" || env.waitingReason === "feedback") return "input";
    return "waiting";
  }

  const holdActive = Boolean(env.morphToolHold && now < env.morphToolHold.until);
  if (env.liveState === "tool_running" || holdActive) {
    mState.thinkingStartedAt = 0;
    const cat =
      env.liveState === "tool_running"
        ? env.activeToolCategory || (holdActive ? env.morphToolHold.category : "")
        : env.morphToolHold.category;
    return mapToolCategoryToShape(cat);
  }

  if (tr && tr.kind === "done" && now < tr.until && env.liveState === "idle") {
    mState.thinkingStartedAt = 0;
    return "done";
  }

  if (env.liveState === "thinking" || (env.liveState === "active" && isThinking)) {
    if (mState.thinkingStartedAt === 0) {
      mState.thinkingStartedAt = now;
    }
    return now - mState.thinkingStartedAt >= DEEP_THINK_THRESHOLD_MS ? "thinking_deep" : "thinking";
  }

  mState.thinkingStartedAt = 0;
  return "sphere";
}

function triggerWave(now, kind, duration = 560) {
  mState.regroupWave.active = true;
  mState.regroupWave.start = now;
  mState.regroupWave.duration = duration;
  mState.regroupWave.kind = kind;
}

function advanceMorphState(desired, now, drag3D) {
  const effectiveDest = mState.queuedShape || mState.targetShape;

  if (desired === effectiveDest) {
    mState.pendingShape = null;
  } else {
    if (mState.pendingShape !== desired) {
      mState.pendingShape = desired;
      mState.pendingSince = now;
    } else if (now - mState.pendingSince >= (isToolShape(desired) ? 20 : DEBOUNCE_MS)) {
      mState.pendingShape = null;

      if (mState.stage === "morph" && mState.targetShape === "sphere" && mState.queuedShape !== null) {
        mState.queuedShape = desired === "sphere" ? null : desired;
      } else if (mState.stage === "hold" && mState.targetShape === "sphere") {
        mState.queuedShape = desired === "sphere" ? null : desired;
      } else if (mState.targetShape === "sphere" && desired !== "sphere") {
        // Direct: sphere -> emblem
        mState.queuedShape = null;
        beginMorphStage(desired, now, EXPAND_DURATION_MS, 0.52, drag3D);
      } else if (mState.targetShape !== "sphere" && desired === "sphere") {
        // Direct: emblem -> sphere
        mState.queuedShape = null;
        beginMorphStage("sphere", now, COLLAPSE_DURATION_MS, 0.44, drag3D);
      } else if (
        (mState.targetShape === "thinking" && desired === "thinking_deep") ||
        (mState.targetShape === "thinking_deep" && desired === "thinking")
      ) {
        // Direct seamless evolution: ( • • • ) <-> 3D ∞ reasoning loop
        mState.queuedShape = null;
        beginMorphStage(desired, now, DEEP_EVOLVE_DURATION_MS, 0.62, drag3D);
      } else if (isToolShape(mState.targetShape) && isToolShape(desired)) {
        // Fluid direct handoff between tool emblems without an extra sphere bounce
        mState.queuedShape = null;
        beginMorphStage(desired, now, TOOL_SWITCH_DURATION_MS, 0.55, drag3D);
      } else if (mState.targetShape !== "sphere" && desired !== "sphere") {
        // Two-stage hub-and-spoke: emblem A -> fast regroup to sphere -> hold -> emblem B
        mState.queuedShape = desired;
        mState.holdDuration = REGROUP_HOLD_MS;
        beginMorphStage("sphere", now, REGROUP_DURATION_MS, 0.68, drag3D);
      }
    }
  }

  if (mState.stage === "morph") {
    const elapsed = now - mState.stageStart;
    const rawGlobal = mState.stageDuration > 0 ? elapsed / mState.stageDuration : 1;

    for (let i = 0; i < PARTICLE_COUNT; i++) {
      const delay = mState.pStagger[i];
      const span = Math.max(0.25, 1 - delay);
      const t = Math.max(0, Math.min(1, (rawGlobal - delay) / span));

      const inv = 1 - t;
      let ease = 1 - inv * inv * inv;
      if (mState.toIsEmblem && t < 1) {
        const c1 = 0.55;
        ease = 1 + (c1 + 1) * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
      }

      const fx = mState.fromX[i];
      const fy = mState.fromY[i];
      const fz = mState.fromZ[i];
      const tx = mState.toX[i];
      const ty = mState.toY[i];
      const tz = mState.toZ[i];

      let x = fx + (tx - fx) * ease;
      let y = fy + (ty - fy) * ease;
      let z = fz + (tz - fz) * ease;

      const arc = Math.sin(Math.PI * t);
      if (arc > 0.001) {
        const sw = arc * mState.swirlPower * 0.28;
        const sgn = mState.pSwirlSign[i];
        const rx = x * Math.cos(sw * sgn) - z * Math.sin(sw * sgn);
        const rz = x * Math.sin(sw * sgn) + z * Math.cos(sw * sgn);
        const puff = 1 + arc * 0.07 * (mState.toIsEmblem ? 1 : -0.45);
        x = rx * puff;
        y = (y + arc * sgn * 0.04) * puff;
        z = rz * puff;
      }

      mState.posX[i] = x;
      mState.posY[i] = y;
      mState.posZ[i] = z;
      mState.pRole[i] = t > 0.5 ? mState.pToRole[i] : mState.pFromRole[i];
    }

    if (rawGlobal >= 1) {
      for (let i = 0; i < PARTICLE_COUNT; i++) {
        mState.posX[i] = mState.toX[i];
        mState.posY[i] = mState.toY[i];
        mState.posZ[i] = mState.toZ[i];
        mState.pRole[i] = mState.pToRole[i];
      }
      mState.currentShape = mState.targetShape;

      if (mState.currentShape === "sphere" && mState.queuedShape) {
        mState.stage = "hold";
        mState.stageStart = now;
        triggerWave(now, "regroup", 380);
      } else {
        mState.stage = "idle";
        if (mState.currentShape === "done" && mState.lastDoneWaveShape !== "done") {
          mState.lastDoneWaveShape = "done";
          triggerWave(now, "done", 720);
        } else if (mState.currentShape !== "done") {
          mState.lastDoneWaveShape = "";
        }
      }
    }
  } else if (mState.stage === "hold") {
    if (now - mState.stageStart >= mState.holdDuration) {
      const next = mState.queuedShape;
      mState.queuedShape = null;
      if (next && next !== "sphere") {
        beginMorphStage(next, now, SECOND_EXPAND_DURATION_MS, 0.62, drag3D);
      } else {
        mState.stage = "idle";
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Palette & Rendering
// ---------------------------------------------------------------------------
function getShapePalette(shapeId, COLORS) {
  const spark = COLORS.isLight ? COLORS.nodeText : COLORS.sparkCore;
  switch (shapeId) {
    case "tool_web":
      return {
        primary: COLORS.cyan,
        hot: COLORS.emeraldText,
        accent: COLORS.emerald,
        spark,
        aura: COLORS.cyan,
      };
    case "tool_agent":
    case "tool_mcp":
      return {
        primary: COLORS.emerald,
        hot: COLORS.cyan,
        accent: COLORS.cyan,
        spark,
        aura: COLORS.emerald,
      };
    case "tool_shell":
    case "tool_fs":
      return {
        primary: COLORS.emerald,
        hot: COLORS.emeraldText,
        accent: COLORS.cyan,
        spark,
        aura: COLORS.emerald,
      };
    case "approve":
    case "input":
    case "waiting":
    case "error":
      return {
        primary: COLORS.coral,
        hot: COLORS.isLight ? COLORS.coral : "#fda4af",
        accent: COLORS.amber,
        spark,
        aura: COLORS.coral,
      };
    case "done":
      return {
        primary: COLORS.cyan,
        hot: COLORS.emeraldText,
        accent: COLORS.emerald,
        spark,
        aura: COLORS.cyan,
      };
    case "thinking":
    case "thinking_deep":
    default:
      return {
        primary: COLORS.amber,
        hot: COLORS.amberHot,
        accent: COLORS.cyan,
        spark,
        aura: COLORS.amber,
      };
  }
}

function drawMorphAura(ctx, x, y, sphereR, act, colorHex, hexAlpha) {
  const r = sphereR * 1.56;
  const grad = ctx.createRadialGradient(x, y, sphereR * 0.1, x, y, r);
  grad.addColorStop(0, hexAlpha(colorHex, 0.08 + 0.16 * act));
  grad.addColorStop(0.48, hexAlpha(colorHex, 0.04 + 0.09 * act));
  grad.addColorStop(1, hexAlpha(colorHex, 0));
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

export function drawMorphMatrix(ctx, llmNode, now, isThinking, dtScale, env) {
  const { COLORS, hexAlpha, neuralState, drag3D, cacheRatio, drawLLMLabel } = env;
  if (!mState.initialized) {
    initParticles();
  }

  const phase = now * 0.001;
  const sphereR = llmNode.r * 1.42;
  const act = neuralState.activity;
  const desired = resolveDesiredShape(env, isThinking, now);

  advanceMorphState(desired, now, drag3D);

  const displayShape = mState.stage === "morph" ? mState.targetShape : mState.currentShape;
  const isEmblemVisual = displayShape !== "sphere";
  const pal = getShapePalette(displayShape, COLORS);

  // Smooth camera blend: 0 = free-spinning sphere, 1 = front-facing 3D emblem + relative drag
  const targetBlend = mState.toIsEmblem ? 1 : 0;
  mState.camBlend += (targetBlend - mState.camBlend) * Math.min(1, 0.14 * dtScale);

  if (mState.toIsEmblem && !drag3D.dragging) {
    drag3D.rotY += (mState.dragBaseY - drag3D.rotY) * Math.min(1, 0.04 * dtScale);
    drag3D.rotX += (mState.dragBaseX - drag3D.rotX) * Math.min(1, 0.04 * dtScale);
  }

  const sphereYaw = neuralState.spinAngle * 0.72 + drag3D.rotY;
  const spherePitch = 0.28 + Math.sin(phase * 0.5) * 0.14 + drag3D.rotX;

  const relDragY = drag3D.rotY - mState.dragBaseY;
  const relDragX = drag3D.rotX - mState.dragBaseX;
  const isDeepThinking = displayShape === "thinking_deep";
  const isWebGlobe = displayShape === "tool_web";
  const isAgentSwarm = displayShape === "tool_agent";

  let emblemYaw = Math.sin(phase * 0.8) * 0.16 + relDragY * 0.9;
  let emblemPitch = Math.sin(phase * 0.6) * 0.10 + relDragX * 0.9;
  if (isDeepThinking) {
    emblemYaw = Math.sin(phase * 0.72) * 0.28 + relDragY * 0.9;
    emblemPitch = 0.16 + Math.sin(phase * 0.55) * 0.14 + relDragX * 0.9;
  } else if (isWebGlobe) {
    emblemYaw = phase * 0.85 + relDragY * 0.9;
    emblemPitch = 0.30 + Math.sin(phase * 0.5) * 0.08 + relDragX * 0.9;
  } else if (isAgentSwarm) {
    emblemYaw = phase * 0.82 + relDragY * 0.9;
    emblemPitch = 0.44 + Math.sin(phase * 0.5) * 0.08 + relDragX * 0.9;
  }

  const cosYs = Math.cos(sphereYaw);
  const sinYs = Math.sin(sphereYaw);
  const cosXs = Math.cos(spherePitch);
  const sinXs = Math.sin(spherePitch);
  const cosYt = Math.cos(emblemYaw);
  const sinYt = Math.sin(emblemYaw);
  const cosXt = Math.cos(emblemPitch);
  const sinXt = Math.sin(emblemPitch);

  // Terminal cursor blink cadence (~520ms cycle)
  const cursorCycle = (now % 1040) / 1040;
  const cursorOn = cursorCycle < 0.58;
  const cursorGlow = cursorOn ? 1.0 : 0.16;

  // Periodic subtle horizontal micro-glitch for ERROR !
  const isErrorGlitch = displayShape === "error" && (now % 920) < 110;
  const glitchRow = Math.floor((now / 85) % 9);

  // Calm breathing for waiting_user emblems
  const isWaitingVisual = displayShape === "approve" || displayShape === "input" || displayShape === "waiting";
  const waitBreath = isWaitingVisual ? 0.74 + 0.26 * Math.sin(phase * 3.8) : 1;

  // Gentle vertical float for ( ? )
  const questionFloat = displayShape === "input" || displayShape === "waiting" ? Math.sin(phase * 2.5) * 0.032 : 0;

  ctx.save();
  drawMorphAura(ctx, llmNode.x, llmNode.y, sphereR, isEmblemVisual ? Math.max(0.55, act) : act, pal.aura, hexAlpha);

  // Subtle dotted outer reticle in sphere mode, fades away when displaying emblem
  const reticleAlpha = (1 - mState.camBlend) * (0.18 + 0.34 * act);
  if (reticleAlpha > 0.015) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(llmNode.x, llmNode.y, sphereR * 1.09, 0, Math.PI * 2);
    ctx.setLineDash([1.5, 4.5]);
    ctx.lineDashOffset = -neuralState.spinAngle * 22;
    ctx.strokeStyle = hexAlpha(pal.primary, reticleAlpha);
    ctx.lineWidth = 1.1;
    ctx.stroke();
    ctx.restore();
  }

  // Regroup & completion expanding ring waves
  if (mState.regroupWave.active) {
    const wp = (now - mState.regroupWave.start) / mState.regroupWave.duration;
    if (wp >= 1) {
      mState.regroupWave.active = false;
    } else if (wp >= 0) {
      const eased = 1 - Math.pow(1 - wp, 3);
      const isDoneWave = mState.regroupWave.kind === "done";
      const waveR = sphereR * (isDoneWave ? 0.45 + eased * 1.0 : 0.3 + eased * 0.85);
      const wAlpha = (1 - wp) * (isDoneWave ? 0.58 : 0.42);
      ctx.beginPath();
      ctx.arc(llmNode.x, llmNode.y, waveR, 0, Math.PI * 2);
      ctx.strokeStyle = hexAlpha(isDoneWave ? COLORS.cyan : pal.spark, wAlpha);
      ctx.lineWidth = isDoneWave ? 1.5 : 1.2;
      ctx.stroke();
    }
  }

  // Calm coral radar pulse for waiting_user emblems
  if (isWaitingVisual) {
    const wp = (now % 2100) / 2100;
    const radR = sphereR * (0.72 + wp * 0.62);
    ctx.beginPath();
    ctx.arc(llmNode.x, llmNode.y, radR, 0, Math.PI * 2);
    ctx.strokeStyle = hexAlpha(COLORS.coral, (1 - wp) * 0.3);
    ctx.lineWidth = 1.1;
    ctx.stroke();
  }

  const cyanThreshold = cacheRatio * 0.45;
  const camDist = 3.0;

  for (let i = 0; i < PARTICLE_COUNT; i++) {
    let px = mState.posX[i];
    let py = mState.posY[i];
    let pz = mState.posZ[i];
    const role = mState.pRole[i]; // 0 frame, 1 core, 2 halo
    const dotSlot = mState.pDotSlot[i];
    const seed = mState.pSeed[i];

    // Tight ambient halo motes gently breathe around the silhouette
    if (role === 2) {
      const b = 1 + Math.sin(phase * 1.45 + seed * 14.0) * 0.025;
      px *= b;
      py *= b;
      pz *= b;
    } else if (!isEmblemVisual && mState.stage === "idle") {
      const b = 1 + 0.018 * Math.sin(phase * 1.6 + seed * 6.0);
      px *= b;
      py *= b;
      pz *= b;
    }

    // ( • • • ) volumetric mini-spheres sequential wave bounce & scale pulse
    let thinkWave = 0;
    if (displayShape === "thinking" && dotSlot >= 1 && dotSlot <= 3 && role === 1) {
      const rawW = Math.sin(phase * 3.6 - dotSlot * 0.95);
      thinkWave = Math.max(0, rawW);
      const ballCX = dotSlot === 1 ? -0.44 : dotSlot === 2 ? 0 : 0.44;
      const scaleB = 1 + 0.22 * thinkWave;
      px = ballCX + (px - ballCX) * scaleB;
      py = py * scaleB - 0.13 * thinkWave;
      pz = pz * scaleB;
    }

    // ( ? ) subtle vertical float on center symbol
    if (questionFloat !== 0 && role === 1) {
      py += questionFloat;
    }

    // [ × ] subtle periodic horizontal glitch on a couple of rows
    if (isErrorGlitch && role === 1 && (mState.pRowIdx[i] === glitchRow || mState.pRowIdx[i] === (glitchRow + 3) % 9)) {
      px += (glitchRow % 2 === 0 ? 1 : -1) * 0.055;
    }

    // Rotate under blended camera orientation (sphere orbit <-> front-facing 3D emblem)
    const sx1 = px * cosYs - pz * sinYs;
    const sz1 = px * sinYs + pz * cosYs;
    const sy2 = py * cosXs - sz1 * sinXs;
    const sz2 = py * sinXs + sz1 * cosXs;

    const tx1 = px * cosYt - pz * sinYt;
    const tz1 = px * sinYt + pz * cosYt;
    const ty2 = py * cosXt - tz1 * sinXt;
    const tz2 = py * sinXt + tz1 * cosXt;

    const rx = sx1 + (tx1 - sx1) * mState.camBlend;
    const ry = sy2 + (ty2 - sy2) * mState.camBlend;
    const rz = sz2 + (tz2 - sz2) * mState.camBlend;

    const persp = camDist / Math.max(0.55, camDist - rz);
    const sx = llmNode.x + rx * sphereR * persp;
    const sy = llmNode.y + ry * sphereR * persp;

    let col = pal.primary;
    let alpha = 1;
    let sz = mState.pSize[i] * persp;

    if (role === 2) {
      // Tight, restrained halo dust
      col = seed < 0.42 ? pal.accent : pal.primary;
      const depthFade = Math.max(0.2, Math.min(1, (rz + 1.15) * 0.48));
      alpha = depthFade * (COLORS.isLight ? 0.22 : 0.24);
      sz = Math.min(1.3, sz * 0.85);
    } else if (!isEmblemVisual) {
      // Minimalist Fibonacci sphere
      const front = Math.max(0.14, Math.min(1, (rz + 1.15) * 0.46));
      let shimmer = 0;
      if (act > 0.16) {
        const w1 = Math.sin(px * 3.8 - phase * 4.2 + py * 2.4);
        shimmer = Math.max(0, (w1 - 0.2) * act);
      }
      const isCyan = seed < cyanThreshold;
      col = isCyan ? COLORS.cyan : COLORS.amber;
      if (shimmer > 0.58) col = pal.spark;
      else if (shimmer > 0.28 && !isCyan) col = COLORS.amberHot;

      const baseA = COLORS.isLight ? 0.42 : 0.30;
      alpha = Math.min(1, front * (role === 1 ? 0.72 : 1.0) * (baseA + 0.52 * act + 0.55 * shimmer));
      sz *= 0.82 + 0.26 * shimmer;
    } else {
      // Sculptural 1:1 3D emblem (frame + core)
      const zRelief = rz >= -0.02 ? 1.0 : 0.66;
      const baseA = COLORS.isLight ? 0.86 : 0.82;

      if (isDeepThinking) {
        // Unframed 3D ∞ reasoning loop with 3 comet-like pulses racing along the ribbon
        const u = mState.pCurveU[i];
        let pulse = 0;
        for (let k = 0; k < 3; k++) {
          const head = (phase * 0.52 + k / 3) % 1;
          let dist = head - u;
          if (dist < 0) dist += 1;
          if (dist < 0.24) {
            const tail = 1 - dist / 0.24;
            pulse = Math.max(pulse, tail * tail);
          }
        }
        const breath = 0.85 + 0.15 * Math.sin(phase * 2.6 + u * Math.PI * 2);
        const isCacheTint = seed < cacheRatio * 0.35;
        if (pulse > 0.64) col = pal.spark;
        else if (pulse > 0.28) col = isCacheTint ? COLORS.cyan : pal.hot;
        else col = isCacheTint ? COLORS.cyan : pal.primary;

        const layerWeight = role === 0 ? 0.76 : 0.98;
        alpha = Math.min(1, baseA * layerWeight * zRelief * breath * (0.48 + 0.52 * pulse) + pulse * 0.28);
        sz *= (role === 0 ? 0.86 : 0.94) + 0.44 * pulse;
      } else if (role === 0) {
        // Frame ring, rounded-square, document, globe latitudes, swarm beams, or hexagon
        if (displayShape === "tool_web") {
          const u = mState.pCurveU[i];
          const head = (phase * 0.62 + dotSlot * 0.27) % 1;
          let d = head - u;
          if (d < 0) d += 1;
          const p = d < 0.22 ? Math.pow(1 - d / 0.22, 2) : 0;
          col = p > 0.6 ? pal.spark : p > 0.25 ? COLORS.emerald : COLORS.cyan;
          alpha = Math.min(1, baseA * 0.74 * zRelief * (0.58 + 0.42 * p) + p * 0.25);
          sz *= 0.84 + 0.30 * p;
        } else if (displayShape === "tool_agent" && dotSlot >= 1 && dotSlot <= 3) {
          // Bidirectional pulse traveling between hub and satellite
          const f = mState.pCurveU[i];
          const ping = (phase * 1.4 + dotSlot * 0.33) % 1;
          const dist = Math.abs(f - (ping < 0.5 ? ping * 2 : (1 - ping) * 2));
          const p = dist < 0.22 ? 1 - dist / 0.22 : 0;
          col = p > 0.6 ? pal.spark : COLORS.cyan;
          alpha = Math.min(1, baseA * (0.35 + 0.65 * p) * zRelief);
          sz *= 0.8 + 0.4 * p;
        } else {
          const ang = Math.atan2(py, px);
          const sweepSpeed = displayShape === "thinking" ? 2.6 : displayShape === "tool_mcp" ? 2.8 : 1.8;
          const rimSweep = Math.pow(Math.max(0, Math.sin(ang * 2 - phase * sweepSpeed) * 0.5 + 0.5), 3.0);
          col = rimSweep > 0.62 ? pal.hot : pal.primary;
          alpha = Math.min(1, baseA * (displayShape === "thinking" ? 0.64 : 0.74) * zRelief * waitBreath + rimSweep * 0.28);
          sz *= 0.84 + 0.18 * rimSweep;
        }
      } else {
        // Bold center symbol
        let sparkBoost = 0;
        let alphaMult = 1.0;

        if (displayShape === "thinking") {
          sparkBoost = thinkWave;
          col = thinkWave > 0.66 ? pal.spark : thinkWave > 0.28 ? pal.hot : pal.primary;
          alphaMult = 0.68 + 0.32 * thinkWave;
        } else if (displayShape === "tool_shell") {
          if (dotSlot === 4) {
            // Terminal cursor `_` smooth blink
            col = cursorOn ? pal.spark : pal.primary;
            alphaMult = cursorGlow;
            sparkBoost = cursorOn ? 0.5 : 0;
          } else {
            // Chevron `>` energetic emerald execution pulse
            const chevPulse = Math.max(0, Math.sin(phase * 4.2 - px * 2.2) * 0.5 + 0.5);
            sparkBoost = chevPulse * 0.72;
            col = chevPulse > 0.74 ? pal.spark : chevPulse > 0.36 ? pal.hot : pal.primary;
          }
        } else if (displayShape === "tool_fs") {
          // Top-to-bottom scan beam reading/editing the 4 code lines
          const scanLine = (phase * 2.2) % 4.5;
          const rowDist = Math.abs(mState.pRowIdx[i] - scanLine);
          const scan = rowDist < 0.85 ? 1 - rowDist / 0.85 : 0;
          sparkBoost = scan;
          col = scan > 0.65 ? pal.spark : scan > 0.28 ? pal.hot : pal.primary;
          alphaMult = 0.62 + 0.38 * scan;
        } else if (displayShape === "tool_web") {
          const u = mState.pCurveU[i];
          const head = (phase * 0.48 + dotSlot * 0.25) % 1;
          let d = head - u;
          if (d < 0) d += 1;
          const p = d < 0.20 ? Math.pow(1 - d / 0.20, 2) : 0;
          sparkBoost = p * 0.85;
          col = p > 0.62 ? pal.spark : p > 0.24 ? COLORS.emerald : COLORS.cyan;
          alphaMult = 0.64 + 0.36 * p;
        } else if (displayShape === "tool_agent") {
          if (dotSlot === 0) {
            // Central hub breathes warmly
            const hubPulse = 0.5 + 0.5 * Math.sin(phase * 3.4);
            sparkBoost = hubPulse * 0.55;
            col = hubPulse > 0.7 ? pal.spark : COLORS.emerald;
          } else {
            // Satellites flare when the radial beam pulse hits them
            const ping = (phase * 1.4 + dotSlot * 0.33) % 1;
            const flare = ping > 0.35 && ping < 0.65 ? 1 - Math.abs(ping - 0.5) / 0.15 : 0;
            sparkBoost = flare * 0.9;
            col = flare > 0.6 ? pal.spark : COLORS.cyan;
          }
        } else if (displayShape === "tool_mcp") {
          // Bidirectional protocol arrows: top left->right (emerald), bottom right->left (cyan)
          if (dotSlot === 1) {
            const w = Math.max(0, Math.sin(px * 4.5 - phase * 5.2) * 0.5 + 0.5);
            sparkBoost = w * 0.78;
            col = w > 0.7 ? pal.spark : COLORS.emerald;
          } else {
            const w = Math.max(0, Math.sin(px * 4.5 + phase * 5.2) * 0.5 + 0.5);
            sparkBoost = w * 0.78;
            col = w > 0.7 ? pal.spark : COLORS.cyan;
          }
        } else if (displayShape === "done") {
          const sweep = Math.max(0, Math.sin(phase * 3.0 - px * 2.4) * 0.5 + 0.5);
          sparkBoost = sweep * 0.65;
          col = sweep > 0.7 ? pal.spark : seed < 0.4 ? COLORS.emerald : pal.primary;
        } else {
          // approve / input / waiting / error
          col = waitBreath > 0.94 ? pal.spark : waitBreath > 0.82 ? pal.hot : pal.primary;
        }

        alpha = Math.min(1, baseA * zRelief * waitBreath * alphaMult + sparkBoost * 0.2);
        sz *= 0.92 + 0.28 * sparkBoost;
      }
    }

    if (alpha <= 0.02) continue;
    ctx.fillStyle = hexAlpha(col, alpha);
    ctx.fillRect(sx - sz * 0.5, sy - sz * 0.5, sz, sz);
  }

  // Keep standard top LLM ENGINE + model name + THINKING... pill above the 1:1 emblem
  drawLLMLabel(ctx, llmNode, phase, isThinking, "above", sphereR * 1.24 + 18);
  ctx.restore();
}
