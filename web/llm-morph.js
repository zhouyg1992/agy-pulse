// AGY Pulse — Minimalist 1:1 Sculptural 3D Dot-Matrix Morphing Renderer for LLM ENGINE

const PARTICLE_COUNT = 960;
const FRAME_COUNT = 430;
const CORE_COUNT = 465;
const HALO_COUNT = PARTICLE_COUNT - FRAME_COUNT - CORE_COUNT; // 65

const DEBOUNCE_MS = 85;
const REGROUP_DURATION_MS = 240;
const REGROUP_HOLD_MS = 65;
const EXPAND_DURATION_MS = 460;
const SECOND_EXPAND_DURATION_MS = 430;
const COLLAPSE_DURATION_MS = 380;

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
    case "tool_call":
      return {
        id,
        isEmblem: true,
        pts: buildRoundedSquareFrame(FRAME_COUNT, 0.80, 0.18).concat(
          buildBitmapCore(GLYPH_TERMINAL, CORE_COUNT, 0.50, 0.34, (c) => (c >= 5 ? 4 : 0)),
          buildTightHalo(HALO_COUNT, 1.02, 0.06, 29)
        ),
      };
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
getShape("tool_call");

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
  mState.stage = "idle";
  mState.fromIsEmblem = false;
  mState.toIsEmblem = false;
  mState.camBlend = 0;
  mState.regroupWave.active = false;
  mState.lastDoneWaveShape = "";
}

export function resetMorphMatrixState() {
  mState.initialized = false;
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

function resolveDesiredShape(env, isThinking, now) {
  const tr = env.morphTransient;
  if (tr && tr.kind === "error" && now < tr.until) {
    return "error";
  }

  if (env.liveState === "waiting_user") {
    if (env.waitingReason === "approval") return "approve";
    if (env.waitingReason === "question" || env.waitingReason === "feedback") return "input";
    return "waiting";
  }

  if (env.liveState === "tool_running") {
    return "tool_call";
  }

  if (tr && tr.kind === "done" && now < tr.until && env.liveState === "idle") {
    return "done";
  }

  if (env.liveState === "thinking" || (env.liveState === "active" && isThinking)) {
    return "thinking";
  }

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
    } else if (now - mState.pendingSince >= DEBOUNCE_MS) {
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
    case "tool_call":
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
  const emblemYaw = Math.sin(phase * 0.8) * 0.16 + relDragY * 0.9;
  const emblemPitch = Math.sin(phase * 0.6) * 0.10 + relDragX * 0.9;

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

      if (role === 0) {
        // Frame ring or rounded-square window
        const ang = Math.atan2(py, px);
        const rimSweep = Math.pow(Math.max(0, Math.sin(ang * 2 - phase * (displayShape === "thinking" ? 2.6 : 1.8)) * 0.5 + 0.5), 3.0);
        col = rimSweep > 0.62 ? pal.hot : pal.primary;
        alpha = Math.min(1, baseA * (displayShape === "thinking" ? 0.64 : 0.74) * zRelief * waitBreath + rimSweep * 0.28);
        sz *= 0.84 + 0.18 * rimSweep;
      } else {
        // Bold center symbol
        let sparkBoost = 0;
        let alphaMult = 1.0;

        if (displayShape === "thinking") {
          sparkBoost = thinkWave;
          col = thinkWave > 0.66 ? pal.spark : thinkWave > 0.28 ? pal.hot : pal.primary;
          alphaMult = 0.68 + 0.32 * thinkWave;
        } else if (displayShape === "tool_call") {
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

  // Optional 3 orbiting cyan satellites when a subagent is active during tool_call
  if (displayShape === "tool_call" && env.hasSubagent) {
    const orbR = sphereR * 1.02;
    for (let s = 0; s < 3; s++) {
      const a = phase * 2.2 + (s * Math.PI * 2) / 3;
      const ox = llmNode.x + Math.cos(a) * orbR;
      const oy = llmNode.y + Math.sin(a) * (orbR * 0.48);
      const front = Math.sin(a) >= 0;
      ctx.fillStyle = hexAlpha(COLORS.cyan, front ? 0.94 : 0.36);
      ctx.beginPath();
      ctx.arc(ox, oy, front ? 2.6 : 1.7, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Keep standard top LLM ENGINE + model name + THINKING... pill above the 1:1 emblem
  drawLLMLabel(ctx, llmNode, phase, isThinking, "above", sphereR * 1.24 + 18);
  ctx.restore();
}
