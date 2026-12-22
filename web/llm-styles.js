// AGY Pulse — Extended 3D & Topological Renderers for LLM ENGINE
import { drawMorphMatrix, resetMorphMatrixState } from "./llm-morph.js";

export const LLM_STYLE_IDS = new Set([
  "point-cloud",
  "prism-sphere",
  "event-horizon",
  "dyson-rings",
  "toroidal-flux",
  "tesseract-4d",
  "neural-geodesic",
  "morph-matrix",
]);

export function isValidLLMStyle(style) {
  return LLM_STYLE_IDS.has(style);
}

// ---------------------------------------------------------------------------
// Shared 3D Math, Projection & Atmosphere Helpers
// ---------------------------------------------------------------------------
function rot3D(x, y, z, yaw, pitch) {
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const cx = Math.cos(pitch);
  const sx = Math.sin(pitch);

  const x1 = x * cy - z * sy;
  const z1 = x * sy + z * cy;
  const y2 = y * cx - z1 * sx;
  const z2 = y * sx + z1 * cx;
  return { x: x1, y: y2, z: z2 };
}

function project3D(x, y, z, cx, cy, scale, camDist = 3.2) {
  const k = camDist / Math.max(0.45, camDist - z);
  return {
    sx: cx + x * scale * k,
    sy: cy + y * scale * k,
    z,
    k,
  };
}

function drawAura(ctx, x, y, sphereR, act, COLORS, hexAlpha, radiusMult = 1.65) {
  const r = sphereR * radiusMult;
  const grad = ctx.createRadialGradient(x, y, sphereR * 0.12, x, y, r);
  grad.addColorStop(0, hexAlpha(COLORS.amberHot, 0.09 + 0.19 * act));
  grad.addColorStop(0.45, hexAlpha(COLORS.amber, 0.06 + 0.13 * act));
  grad.addColorStop(0.75, hexAlpha(COLORS.cyan, 0.03 + 0.07 * act));
  grad.addColorStop(1, hexAlpha(COLORS.amber, 0));
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

function drawImpactWave(ctx, x, y, sphereR, neuralState, COLORS, hexAlpha, maxMult = 1.38) {
  if (neuralState.impactPower <= 0.03) return;
  const p = (neuralState.impactPhase * 0.55) % 1;
  const r = sphereR * (0.45 + p * (maxMult - 0.45));
  const alpha = neuralState.impactPower * (1 - p) * 0.55;
  if (alpha <= 0.01) return;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.strokeStyle = hexAlpha(COLORS.sparkCore, alpha);
  ctx.lineWidth = 1.4;
  ctx.stroke();
}

function hash01(i, salt = 1) {
  const x = Math.sin((i + 1) * 12.9898 + salt * 78.233) * 43758.5453;
  return x - Math.floor(x);
}

// ---------------------------------------------------------------------------
// 1. Event Horizon — Black Hole Accretion Disk & Gravitational Lensing
// ---------------------------------------------------------------------------
const horizonData = (() => {
  const disk = [];
  const diskCount = 620;
  for (let i = 0; i < diskCount; i++) {
    const u = hash01(i, 1);
    const r = 0.46 + Math.pow(u, 1.35) * 1.02;
    const angle = hash01(i, 2) * Math.PI * 2;
    const omega = 0.95 / Math.pow(r, 1.4);
    const yScatter = (hash01(i, 3) - 0.5) * 0.1 * r;
    disk.push({
      r,
      angle,
      omega,
      yScatter,
      size: 1.0 + hash01(i, 4) * 1.45,
      seed: (i * 0.6180339) % 1,
    });
  }

  const lens = [];
  const lensCount = 160;
  for (let i = 0; i < lensCount; i++) {
    const upper = i % 2 === 0;
    const r = 0.43 + hash01(i, 5) * 0.29;
    const arcT = hash01(i, 6);
    const theta = Math.PI * (0.08 + arcT * 0.84) * (upper ? -1 : 1);
    lens.push({
      r,
      theta,
      speed: (0.6 + hash01(i, 7) * 0.9) * (upper ? 1 : -1),
      zBias: -0.22 - hash01(i, 8) * 0.25,
      size: 0.9 + hash01(i, 9) * 1.15,
      seed: ((i + 19) * 0.6180339) % 1,
    });
  }

  return { disk, lens };
})();

function drawEventHorizon(ctx, llmNode, now, isThinking, dtScale, env) {
  const { COLORS, hexAlpha, neuralState, drag3D, cacheRatio, drawLLMLabel } = env;
  const phase = now * 0.001;
  const dtSec = (dtScale * 16.667) / 1000;
  const u = neuralState.thinkingRamp;
  const speedCurve = Math.pow(u, 1.85);
  const act = neuralState.activity;
  const sphereR = llmNode.r * 1.42;

  const pitch = 0.36 + Math.sin(phase * 0.4) * 0.06 + drag3D.rotX;
  const yaw = drag3D.rotY + phase * 0.08;
  const orbitalMul = (0.7 + 3.2 * speedCurve) * dtScale;
  const streakArc = 0.06 + 0.12 * speedCurve;

  const backParticles = [];
  const frontParticles = [];
  const cyanThreshold = cacheRatio * 0.55;

  // Advance and project accretion disk particles
  for (let i = 0; i < horizonData.disk.length; i++) {
    const p = horizonData.disk[i];
    p.angle = (p.angle + p.omega * orbitalMul * 0.018) % (Math.PI * 2);

    const a0 = p.angle;
    const a1 = a0 - streakArc * Math.min(1.6, p.omega * 0.65);

    const pCur = rot3D(Math.cos(a0) * p.r, p.yScatter, Math.sin(a0) * p.r, yaw, pitch);
    const pPrev = rot3D(Math.cos(a1) * p.r, p.yScatter, Math.sin(a1) * p.r, yaw, pitch);

    const prCur = project3D(pCur.x, pCur.y, pCur.z, llmNode.x, llmNode.y, sphereR, 3.4);
    const prPrev = project3D(pPrev.x, pPrev.y, pPrev.z, llmNode.x, llmNode.y, sphereR, 3.4);

    // Doppler beaming: left-approaching side is brighter
    const doppler = 0.55 + 0.45 * Math.max(-1, Math.min(1, -pCur.x / Math.max(0.4, p.r)));
    const isOuterCool = p.r > 1.05 || p.seed < cyanThreshold;
    const item = {
      x0: prPrev.sx,
      y0: prPrev.sy,
      x1: prCur.sx,
      y1: prCur.sy,
      z: pCur.z,
      k: prCur.k,
      r: p.r,
      size: p.size,
      doppler,
      isCool: isOuterCool,
    };

    if (pCur.z < 0) backParticles.push(item);
    else frontParticles.push(item);
  }

  // Project gravitational lensing arcs behind the event horizon
  const lensProjected = [];
  for (let i = 0; i < horizonData.lens.length; i++) {
    const lp = horizonData.lens[i];
    const th = lp.theta + Math.sin(phase * lp.speed + i) * 0.14;
    const lx = Math.cos(th) * lp.r;
    const ly = Math.sin(th) * lp.r * 0.92;
    const lz = lp.zBias;
    const rot = rot3D(lx, ly, lz, drag3D.rotY * 0.35, drag3D.rotX * 0.35);
    const pr = project3D(rot.x, rot.y, rot.z, llmNode.x, llmNode.y, sphereR, 3.4);
    lensProjected.push({
      sx: pr.sx,
      sy: pr.sy,
      k: pr.k,
      r: lp.r,
      size: lp.size,
      isCool: lp.seed < cyanThreshold * 0.8,
    });
  }

  ctx.save();
  drawAura(ctx, llmNode.x, llmNode.y, sphereR, act, COLORS, hexAlpha, 1.75);

  // Relativistic polar jets along tilted spin axis during thinking or surge
  const jetPower = Math.max(Math.max(0, (u - 0.12) / 0.88), neuralState.impactPower * 0.9);
  if (jetPower > 0.02) {
    const axisTop = rot3D(0, -1.45, 0, yaw, pitch);
    const axisBot = rot3D(0, 1.45, 0, yaw, pitch);
    const topP = project3D(axisTop.x, axisTop.y, axisTop.z, llmNode.x, llmNode.y, sphereR, 3.4);
    const botP = project3D(axisBot.x, axisBot.y, axisBot.z, llmNode.x, llmNode.y, sphereR, 3.4);

    for (const endP of [topP, botP]) {
      const dx = endP.sx - llmNode.x;
      const dy = endP.sy - llmNode.y;
      const len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len;
      const ny = dx / len;
      const baseW = sphereR * 0.12;
      const tipW = sphereR * 0.02;

      const jGrad = ctx.createLinearGradient(llmNode.x, llmNode.y, endP.sx, endP.sy);
      jGrad.addColorStop(0.25, hexAlpha(COLORS.sparkCore, 0.32 * jetPower));
      jGrad.addColorStop(0.55, hexAlpha(COLORS.cyan, 0.18 * jetPower));
      jGrad.addColorStop(1, hexAlpha(COLORS.cyan, 0));

      ctx.fillStyle = jGrad;
      ctx.beginPath();
      ctx.moveTo(llmNode.x + nx * baseW, llmNode.y + ny * baseW);
      ctx.lineTo(endP.sx + nx * tipW, endP.sy + ny * tipW);
      ctx.lineTo(endP.sx - nx * tipW, endP.sy - ny * tipW);
      ctx.lineTo(llmNode.x - nx * baseW, llmNode.y - ny * baseW);
      ctx.closePath();
      ctx.fill();

      // Spiraling jet sparks
      for (let s = 0; s < 6; s++) {
        const t = ((phase * (1.2 + speedCurve) + s * 0.167) % 1);
        const dist = 0.28 + t * 0.72;
        const spiral = Math.sin(t * 10 + phase * 5 + s) * sphereR * 0.06 * (1 - t * 0.5);
        const sx = llmNode.x + dx * dist + nx * spiral;
        const sy = llmNode.y + dy * dist + ny * spiral;
        ctx.fillStyle = hexAlpha(s % 2 === 0 ? COLORS.sparkCore : COLORS.cyan, (1 - t) * 0.65 * jetPower);
        ctx.fillRect(sx - 1.1, sy - 1.1, 2.2, 2.2);
      }
    }
  }

  const renderStreak = (pt, depthFade) => {
    const innerHot = pt.r < 0.64;
    let col = pt.isCool ? COLORS.cyan : COLORS.amber;
    if (innerHot && pt.doppler > 0.72) {
      col = COLORS.sparkCore;
    } else if (pt.doppler > 0.66 && !pt.isCool) {
      col = COLORS.amberHot;
    }
    const alpha = Math.min(1, depthFade * pt.doppler * (0.34 + 0.56 * act) * (innerHot ? 1.15 : 0.9));
    ctx.strokeStyle = hexAlpha(col, alpha);
    ctx.lineWidth = pt.size * pt.k * 0.9;
    ctx.beginPath();
    ctx.moveTo(pt.x0, pt.y0);
    ctx.lineTo(pt.x1, pt.y1);
    ctx.stroke();
  };

  // Back-half accretion disk
  ctx.lineCap = "round";
  for (let i = 0; i < backParticles.length; i++) {
    renderStreak(backParticles[i], 0.55);
  }

  // Gravitational lensing arcs behind event horizon
  for (let i = 0; i < lensProjected.length; i++) {
    const lp = lensProjected[i];
    const col = lp.isCool ? COLORS.cyan : lp.r < 0.52 ? COLORS.sparkCore : COLORS.amberHot;
    const alpha = Math.min(1, (0.28 + 0.58 * act) * (1.15 - (lp.r - 0.43) * 1.4));
    ctx.fillStyle = hexAlpha(col, Math.max(0.08, alpha));
    const sz = lp.size * lp.k * 1.05;
    ctx.fillRect(lp.sx - sz * 0.5, lp.sy - sz * 0.5, sz, sz);
  }

  // Pitch-dark Event Horizon core + Photon Ring
  const coreR = sphereR * 0.40;
  const photonR = sphereR * 0.43;

  const rimGlow = ctx.createRadialGradient(llmNode.x, llmNode.y, coreR * 0.85, llmNode.x, llmNode.y, photonR * 1.32);
  rimGlow.addColorStop(0, hexAlpha(COLORS.horizonBg, 0));
  rimGlow.addColorStop(0.55, hexAlpha(COLORS.amberHot, 0.36 + 0.42 * act + neuralState.impactPower * 0.25));
  rimGlow.addColorStop(0.8, hexAlpha(COLORS.amber, 0.14 + 0.22 * act));
  rimGlow.addColorStop(1, hexAlpha(COLORS.amber, 0));
  ctx.fillStyle = rimGlow;
  ctx.beginPath();
  ctx.arc(llmNode.x, llmNode.y, photonR * 1.32, 0, Math.PI * 2);
  ctx.fill();

  ctx.beginPath();
  ctx.arc(llmNode.x, llmNode.y, coreR, 0, Math.PI * 2);
  ctx.fillStyle = COLORS.horizonBg;
  ctx.fill();

  ctx.beginPath();
  ctx.arc(llmNode.x, llmNode.y, photonR, 0, Math.PI * 2);
  ctx.strokeStyle = hexAlpha(
    isThinking || neuralState.impactPower > 0.2 ? COLORS.sparkCore : COLORS.amberHot,
    0.55 + 0.4 * act + 0.25 * Math.sin(phase * 4.5 + dtSec)
  );
  ctx.lineWidth = 1.6 + 0.9 * act;
  ctx.stroke();

  // Front-half accretion disk crossing in front of the black hole
  for (let i = 0; i < frontParticles.length; i++) {
    renderStreak(frontParticles[i], 1.0);
  }

  drawImpactWave(ctx, llmNode.x, llmNode.y, sphereR, neuralState, COLORS, hexAlpha, 1.48);
  drawLLMLabel(ctx, llmNode, phase, isThinking, "above", sphereR * 1.30 + 18);
  ctx.restore();
}

// ---------------------------------------------------------------------------
// 2. Dyson Rings — Precision Gyroscope & Context Arc
// ---------------------------------------------------------------------------
function draw3DRingPolyline(ctx, cx, cy, sphereR, radius, segments, yaw, pitch, roll, drag3D, colorFn, width) {
  const cr = Math.cos(roll);
  const sr = Math.sin(roll);
  let prev = null;

  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    const x0 = Math.cos(a) * radius;
    const y0 = Math.sin(a) * radius;
    const rx = x0 * cr - y0 * sr;
    const ry = x0 * sr + y0 * cr;
    const r3 = rot3D(rx, ry, 0, yaw + drag3D.rotY, pitch + drag3D.rotX);
    const pr = project3D(r3.x, r3.y, r3.z, cx, cy, sphereR, 3.3);

    if (prev) {
      const style = colorFn(i / segments, (prev.z + r3.z) * 0.5);
      if (style) {
        ctx.strokeStyle = style;
        ctx.lineWidth = width * ((prev.k + pr.k) * 0.5);
        ctx.beginPath();
        ctx.moveTo(prev.sx, prev.sy);
        ctx.lineTo(pr.sx, pr.sy);
        ctx.stroke();
      }
    }
    prev = pr;
  }
}

const octaVerts = [
  [0, -1, 0],
  [1, 0, 0],
  [0, 0, 1],
  [-1, 0, 0],
  [0, 0, -1],
  [0, 1, 0],
];
const octaEdges = [
  [0, 1], [0, 2], [0, 3], [0, 4],
  [5, 1], [5, 2], [5, 3], [5, 4],
  [1, 2], [2, 3], [3, 4], [4, 1],
];

function drawDysonRings(ctx, llmNode, now, isThinking, _dtScale, env) {
  const { COLORS, hexAlpha, neuralState, drag3D, cacheRatio, contextPct, drawLLMLabel } = env;
  const phase = now * 0.001;
  const u = neuralState.thinkingRamp;
  const bloom = u * u * (3 - 2 * u);
  const act = neuralState.activity;
  const sphereR = llmNode.r * 1.42;
  const expand = 1 + 0.08 * bloom;

  ctx.save();
  drawAura(ctx, llmNode.x, llmNode.y, sphereR, act, COLORS, hexAlpha, 1.68);

  const spin = neuralState.spinAngle;
  const counter = neuralState.counterAngle;

  // Ring 1 (outer): precision segmented instrument ring + radial ticks + Context Arc
  const r1 = 1.18 * expand;
  const y1 = spin * 0.28;
  const p1 = 0.48 + Math.sin(phase * 0.45) * 0.12;
  const rl1 = spin * 0.16;
  draw3DRingPolyline(
    ctx,
    llmNode.x,
    llmNode.y,
    sphereR,
    r1,
    72,
    y1,
    p1,
    rl1,
    drag3D,
    (t, z) => {
      if (Math.floor(t * 24) % 4 === 3) return null;
      const depth = z >= 0 ? 1 : 0.35;
      return hexAlpha(COLORS.cyan, depth * (0.28 + 0.36 * act));
    },
    1.15
  );

  // Radial tick marks every 15 degrees on Ring 1
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2 + rl1;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const inner = rot3D(ca * (r1 - 0.04), sa * (r1 - 0.04), 0, y1 + drag3D.rotY, p1 + drag3D.rotX);
    const outer = rot3D(ca * (r1 + 0.045), sa * (r1 + 0.045), 0, y1 + drag3D.rotY, p1 + drag3D.rotX);
    const pIn = project3D(inner.x, inner.y, inner.z, llmNode.x, llmNode.y, sphereR, 3.3);
    const pOut = project3D(outer.x, outer.y, outer.z, llmNode.x, llmNode.y, sphereR, 3.3);
    const depth = inner.z >= 0 ? 1 : 0.3;
    ctx.strokeStyle = hexAlpha(i % 6 === 0 ? COLORS.amberHot : COLORS.cyan, depth * (0.35 + 0.4 * act));
    ctx.lineWidth = i % 6 === 0 ? 1.5 : 1.0;
    ctx.beginPath();
    ctx.moveTo(pIn.sx, pIn.sy);
    ctx.lineTo(pOut.sx, pOut.sy);
    ctx.stroke();
  }

  // Highlighted Context Usage Arc on Ring 1
  const ctxFrac = typeof contextPct === "number" ? Math.max(0.04, Math.min(1, contextPct / 100)) : 0.35;
  const ctxColor = typeof contextPct === "number" && contextPct > 80 ? COLORS.coral : COLORS.amberHot;
  draw3DRingPolyline(
    ctx,
    llmNode.x,
    llmNode.y,
    sphereR,
    r1 + 0.06,
    64,
    y1,
    p1,
    rl1 - phase * 0.2,
    drag3D,
    (t, z) => {
      if (t > ctxFrac) return null;
      const depth = z >= 0 ? 1 : 0.45;
      return hexAlpha(ctxColor, depth * (0.65 + 0.3 * act));
    },
    2.1
  );

  // Ring 2: double-rail gimbal with 4 cardinal diamond emitters + spokes during thinking
  const r2 = 0.98 * expand;
  const y2 = -counter * 0.45 + 0.7;
  const p2 = -0.52 + Math.cos(phase * 0.5) * 0.16;
  const rl2 = counter * 0.25;
  for (const offset of [-0.025, 0.025]) {
    draw3DRingPolyline(
      ctx,
      llmNode.x,
      llmNode.y,
      sphereR,
      r2 + offset,
      56,
      y2,
      p2,
      rl2,
      drag3D,
      (_t, z) => hexAlpha(COLORS.amber, (z >= 0 ? 0.95 : 0.32) * (0.32 + 0.45 * act)),
      1.1
    );
  }
  for (let k = 0; k < 4; k++) {
    const a = (k * Math.PI) / 2 + rl2;
    const pt = rot3D(Math.cos(a) * r2, Math.sin(a) * r2, 0, y2 + drag3D.rotY, p2 + drag3D.rotX);
    const pr = project3D(pt.x, pt.y, pt.z, llmNode.x, llmNode.y, sphereR, 3.3);
    if (bloom > 0.1) {
      ctx.strokeStyle = hexAlpha(COLORS.amberHot, 0.28 * bloom * (pt.z >= 0 ? 1 : 0.4));
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(llmNode.x, llmNode.y);
      ctx.lineTo(pr.sx, pr.sy);
      ctx.stroke();
    }
    const dSz = (3.4 + 2.2 * bloom) * pr.k;
    ctx.fillStyle = hexAlpha(isThinking ? COLORS.sparkCore : COLORS.amberHot, pt.z >= 0 ? 0.95 : 0.4);
    ctx.beginPath();
    ctx.moveTo(pr.sx, pr.sy - dSz);
    ctx.lineTo(pr.sx + dSz, pr.sy);
    ctx.lineTo(pr.sx, pr.sy + dSz);
    ctx.lineTo(pr.sx - dSz, pr.sy);
    ctx.closePath();
    ctx.fill();
  }

  // Ring 3: counter-spinning tilted ring with hot energy arcs
  const r3 = 0.78 * expand;
  const y3 = spin * 0.62 - 0.5;
  const p3 = 0.85 + Math.sin(phase * 0.65) * 0.22;
  const rl3 = -spin * 0.4;
  draw3DRingPolyline(
    ctx,
    llmNode.x,
    llmNode.y,
    sphereR,
    r3,
    48,
    y3,
    p3,
    rl3,
    drag3D,
    (t, z) => {
      const arcHit = (t * 3) % 1 < 0.45;
      const col = arcHit ? COLORS.amberHot : COLORS.cyan;
      const alpha = (z >= 0 ? 1 : 0.3) * (arcHit ? 0.5 + 0.45 * act : 0.2 + 0.2 * cacheRatio);
      return hexAlpha(col, alpha);
    },
    1.5
  );

  // Ring 4: tight fast-spinning containment ring
  const r4 = 0.56 * expand;
  draw3DRingPolyline(
    ctx,
    llmNode.x,
    llmNode.y,
    sphereR,
    r4,
    40,
    counter * 0.95,
    -0.85 + Math.sin(phase * 0.8) * 0.25,
    counter * 0.5,
    drag3D,
    (_t, z) => hexAlpha(COLORS.sparkCore, (z >= 0 ? 0.9 : 0.28) * (0.35 + 0.55 * act)),
    1.25
  );

  // Central plasma core + rotating 3D wireframe octahedron
  const coreR = sphereR * (0.24 + 0.05 * bloom);
  const coreGrad = ctx.createRadialGradient(llmNode.x, llmNode.y, 1, llmNode.x, llmNode.y, coreR * 1.8);
  coreGrad.addColorStop(0, hexAlpha(COLORS.sparkCore, 0.75 + 0.25 * act));
  coreGrad.addColorStop(0.45, hexAlpha(COLORS.amberHot, 0.35 + 0.4 * act));
  coreGrad.addColorStop(1, hexAlpha(COLORS.amber, 0));
  ctx.fillStyle = coreGrad;
  ctx.beginPath();
  ctx.arc(llmNode.x, llmNode.y, coreR * 1.8, 0, Math.PI * 2);
  ctx.fill();

  const octScale = sphereR * 0.26;
  const octPts = octaVerts.map(([vx, vy, vz]) => {
    const r = rot3D(vx, vy, vz, spin * 1.2 + drag3D.rotY, 0.45 + drag3D.rotX);
    return project3D(r.x, r.y, r.z, llmNode.x, llmNode.y, octScale, 3.5);
  });
  ctx.strokeStyle = hexAlpha(COLORS.sparkCore, 0.55 + 0.4 * act);
  ctx.lineWidth = 1.2;
  for (let i = 0; i < octaEdges.length; i++) {
    const [a, b] = octaEdges[i];
    ctx.beginPath();
    ctx.moveTo(octPts[a].sx, octPts[a].sy);
    ctx.lineTo(octPts[b].sx, octPts[b].sy);
    ctx.stroke();
  }

  drawImpactWave(ctx, llmNode.x, llmNode.y, sphereR, neuralState, COLORS, hexAlpha, 1.45);
  drawLLMLabel(ctx, llmNode, phase, isThinking, "above", sphereR * 1.26 + 18);
  ctx.restore();
}

// ---------------------------------------------------------------------------
// 3. Toroidal Flux — Tokamak Magnetic Confinement Field
// ---------------------------------------------------------------------------
const torusParticles = (() => {
  const pts = [];
  const count = 480;
  for (let i = 0; i < count; i++) {
    pts.push({
      u: hash01(i, 11) * Math.PI * 2,
      v: hash01(i, 12) * Math.PI * 2,
      uSpeed: 0.45 + hash01(i, 13) * 0.75,
      vSpeed: 0.85 + hash01(i, 14) * 1.1,
      size: 0.9 + hash01(i, 15) * 1.25,
      seed: (i * 0.6180339) % 1,
    });
  }
  return pts;
})();

function torusPoint(u, v, R, r) {
  const ringR = R + r * Math.cos(v);
  return {
    x: ringR * Math.cos(u),
    y: r * Math.sin(v),
    z: ringR * Math.sin(u),
    ringR,
  };
}

function drawToroidalFlux(ctx, llmNode, now, isThinking, dtScale, env) {
  const { COLORS, hexAlpha, neuralState, drag3D, cacheRatio, drawLLMLabel } = env;
  const phase = now * 0.001;
  const uRamp = neuralState.thinkingRamp;
  const speedCurve = Math.pow(uRamp, 1.85);
  const bloom = uRamp * uRamp * (3 - 2 * uRamp);
  const act = neuralState.activity;
  const sphereR = llmNode.r * 1.42;

  const R = 0.72;
  const r = 0.34 + 0.04 * bloom + 0.05 * neuralState.impactPower * Math.sin(neuralState.impactPhase * 3);
  const yaw = neuralState.spinAngle * 0.35 + drag3D.rotY;
  const pitch = 0.68 + Math.sin(phase * 0.38) * 0.14 + drag3D.rotX;
  const cyanThreshold = cacheRatio * 0.55;

  ctx.save();
  drawAura(ctx, llmNode.x, llmNode.y, sphereR, act, COLORS, hexAlpha, 1.62);

  // Inner magnetic throat glow
  const throatGrad = ctx.createRadialGradient(llmNode.x, llmNode.y, 1, llmNode.x, llmNode.y, sphereR * 0.55);
  throatGrad.addColorStop(0, hexAlpha(COLORS.sparkCore, 0.25 + 0.42 * act));
  throatGrad.addColorStop(0.5, hexAlpha(COLORS.cyan, 0.12 + 0.2 * act));
  throatGrad.addColorStop(1, hexAlpha(COLORS.cyan, 0));
  ctx.fillStyle = throatGrad;
  ctx.beginPath();
  ctx.arc(llmNode.x, llmNode.y, sphereR * 0.55, 0, Math.PI * 2);
  ctx.fill();

  // 16 helical magnetic field lines
  const lineCount = 16;
  const segs = 56;
  const fieldPhase = phase * (0.9 + 2.2 * speedCurve);
  for (let l = 0; l < lineCount; l++) {
    const offset = (l / lineCount) * Math.PI * 2;
    const isCyan = l / lineCount < cyanThreshold;
    const col = isCyan ? COLORS.cyan : COLORS.amber;
    let prev = null;
    for (let s = 0; s <= segs; s++) {
      const u = (s / segs) * Math.PI * 2;
      const v = 2 * u + offset + fieldPhase;
      const tp = torusPoint(u, v, R, r);
      const r3 = rot3D(tp.x, tp.y, tp.z, yaw, pitch);
      const pr = project3D(r3.x, r3.y, r3.z, llmNode.x, llmNode.y, sphereR, 3.2);
      if (prev) {
        const depth = Math.max(0.14, Math.min(1, (r3.z + 1.1) * 0.48));
        ctx.strokeStyle = hexAlpha(col, depth * (0.14 + 0.24 * act));
        ctx.lineWidth = 0.9 * pr.k;
        ctx.beginPath();
        ctx.moveTo(prev.sx, prev.sy);
        ctx.lineTo(pr.sx, pr.sy);
        ctx.stroke();
      }
      prev = pr;
    }
  }

  // 480 Flux particles riding toroidal + poloidal flow
  const flowStep = (0.015 + 0.048 * speedCurve) * dtScale;
  const trailLen = 0.08 + 0.14 * speedCurve;
  ctx.lineCap = "round";

  for (let i = 0; i < torusParticles.length; i++) {
    const p = torusParticles[i];
    p.u = (p.u + p.uSpeed * flowStep) % (Math.PI * 2);
    p.v = (p.v + p.vSpeed * flowStep * 1.35) % (Math.PI * 2);

    const cur = torusPoint(p.u, p.v, R, r);
    const prevT = torusPoint(p.u - p.uSpeed * trailLen, p.v - p.vSpeed * trailLen * 1.35, R, r);

    const rCur = rot3D(cur.x, cur.y, cur.z, yaw, pitch);
    const rPrev = rot3D(prevT.x, prevT.y, prevT.z, yaw, pitch);

    const prCur = project3D(rCur.x, rCur.y, rCur.z, llmNode.x, llmNode.y, sphereR, 3.2);
    const prPrev = project3D(rPrev.x, rPrev.y, rPrev.z, llmNode.x, llmNode.y, sphereR, 3.2);

    const depth = Math.max(0.15, Math.min(1, (rCur.z + 1.15) * 0.48));
    const isPinch = cur.ringR < R - r * 0.35;
    const isCyan = p.seed < cyanThreshold;
    let col = isCyan ? COLORS.cyan : COLORS.amber;
    if (isPinch && (act > 0.22 || neuralState.impactPower > 0.15)) {
      col = COLORS.sparkCore;
    } else if (isPinch && !isCyan) {
      col = COLORS.amberHot;
    }

    const alpha = Math.min(1, depth * (0.3 + 0.6 * act) * (isPinch ? 1.25 : 0.9));
    ctx.strokeStyle = hexAlpha(col, alpha);
    ctx.lineWidth = p.size * prCur.k * 0.95;
    ctx.beginPath();
    ctx.moveTo(prPrev.sx, prPrev.sy);
    ctx.lineTo(prCur.sx, prCur.sy);
    ctx.stroke();
  }

  drawImpactWave(ctx, llmNode.x, llmNode.y, sphereR, neuralState, COLORS, hexAlpha, 1.38);
  drawLLMLabel(ctx, llmNode, phase, isThinking, "above", sphereR * 1.24 + 18);
  ctx.restore();
}

// ---------------------------------------------------------------------------
// 4. 4D Tesseract — Double-Perspective Hypercube Projection
// ---------------------------------------------------------------------------
const tesseractData = (() => {
  const verts = [];
  for (let i = 0; i < 16; i++) {
    verts.push([
      i & 1 ? 1 : -1,
      i & 2 ? 1 : -1,
      i & 4 ? 1 : -1,
      i & 8 ? 1 : -1,
    ]);
  }
  const edges = [];
  for (let i = 0; i < 16; i++) {
    for (let bit = 0; bit < 4; bit++) {
      const j = i ^ (1 << bit);
      if (i < j) {
        edges.push({ a: i, b: j, isWStrut: bit === 3 });
      }
    }
  }
  const sparks = [];
  for (let i = 0; i < 16; i++) {
    sparks.push({
      edgeIdx: (i * 2) % edges.length,
      t: hash01(i, 21),
      speed: 0.45 + hash01(i, 22) * 0.85,
      seed: (i * 0.6180339) % 1,
    });
  }
  return { verts, edges, sparks };
})();

const tesseractAngles = {
  xw: 0.35,
  zw: 0.2,
  yw: 0.1,
};

function drawTesseract4D(ctx, llmNode, now, isThinking, dtScale, env) {
  const { COLORS, hexAlpha, neuralState, drag3D, cacheRatio, drawLLMLabel } = env;
  const phase = now * 0.001;
  const dtSec = (dtScale * 16.667) / 1000;
  const u = neuralState.thinkingRamp;
  const speedCurve = Math.pow(u, 1.85);
  const act = neuralState.activity;
  const sphereR = llmNode.r * 1.42;

  tesseractAngles.xw += dtSec * (0.12 + 1.45 * speedCurve);
  tesseractAngles.zw += dtSec * (0.04 + 1.05 * speedCurve);
  tesseractAngles.yw += dtSec * (0.05 + 0.45 * speedCurve);

  const cxw = Math.cos(tesseractAngles.xw);
  const sxw = Math.sin(tesseractAngles.xw);
  const czw = Math.cos(tesseractAngles.zw);
  const szw = Math.sin(tesseractAngles.zw);
  const cyw = Math.cos(tesseractAngles.yw);
  const syw = Math.sin(tesseractAngles.yw);

  const yaw = neuralState.spinAngle * 0.55 + drag3D.rotY;
  const pitch = 0.35 + Math.sin(phase * 0.42) * 0.16 + drag3D.rotX;

  const projected = new Array(16);
  for (let i = 0; i < 16; i++) {
    let [x, y, z, w] = tesseractData.verts[i];

    // 4D rotations in XW, ZW, and YW planes
    let nx = x * cxw - w * sxw;
    let nw = x * sxw + w * cxw;
    x = nx;
    w = nw;

    let nz = z * czw - w * szw;
    nw = z * szw + w * czw;
    z = nz;
    w = nw;

    let ny = y * cyw - w * syw;
    nw = y * syw + w * cyw;
    y = ny;
    w = nw;

    // 4D -> 3D perspective projection
    const wPersp = 1.65 / (2.7 - w);
    const x3 = x * wPersp;
    const y3 = y * wPersp;
    const z3 = z * wPersp;

    // 3D -> 2D perspective projection
    const r3 = rot3D(x3, y3, z3, yaw, pitch);
    const pr = project3D(r3.x, r3.y, r3.z, llmNode.x, llmNode.y, sphereR * 0.62, 3.2);
    projected[i] = { ...pr, w, wPersp };
  }

  ctx.save();
  drawAura(ctx, llmNode.x, llmNode.y, sphereR, act, COLORS, hexAlpha, 1.62);

  // Subtle circular outer reticle
  ctx.beginPath();
  ctx.arc(llmNode.x, llmNode.y, sphereR * 1.14, 0, Math.PI * 2);
  ctx.setLineDash([2, 6]);
  ctx.lineDashOffset = -neuralState.spinAngle * 18;
  ctx.strokeStyle = hexAlpha(COLORS.cyan, 0.16 + 0.28 * act);
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.setLineDash([]);

  // Sort 32 edges back-to-front by average Z
  const sortedEdges = tesseractData.edges.map((e, idx) => {
    const pA = projected[e.a];
    const pB = projected[e.b];
    return {
      idx,
      pA,
      pB,
      isWStrut: e.isWStrut,
      avgZ: (pA.z + pB.z) * 0.5,
      avgW: (pA.w + pB.w) * 0.5,
    };
  });
  sortedEdges.sort((a, b) => a.avgZ - b.avgZ);

  const cyanBias = cacheRatio;
  for (let i = 0; i < sortedEdges.length; i++) {
    const e = sortedEdges[i];
    const depth = Math.max(0.2, Math.min(1, (e.avgZ + 1.4) * 0.38));
    let col = e.avgW < -0.15 + (cyanBias - 0.35) * 0.6 ? COLORS.cyan : COLORS.amber;
    if (e.isWStrut && (u > 0.25 || neuralState.impactPower > 0.2)) {
      col = neuralState.impactPower > 0.35 ? COLORS.sparkCore : COLORS.amberHot;
    }
    const alpha = Math.min(1, depth * (0.34 + 0.54 * act) * (e.isWStrut ? 1.15 : 0.95));
    ctx.strokeStyle = hexAlpha(col, alpha);
    ctx.lineWidth = (e.isWStrut ? 1.65 : 1.25) * ((e.pA.k + e.pB.k) * 0.5);
    ctx.beginPath();
    ctx.moveTo(e.pA.sx, e.pA.sy);
    ctx.lineTo(e.pB.sx, e.pB.sy);
    ctx.stroke();
  }

  // 16 zipping edge energy sparks
  const sparkStep = dtSec * (0.55 + 1.9 * speedCurve);
  for (let i = 0; i < tesseractData.sparks.length; i++) {
    const sp = tesseractData.sparks[i];
    sp.t += sp.speed * sparkStep;
    if (sp.t >= 1) {
      sp.t -= 1;
      sp.edgeIdx = (sp.edgeIdx + 7) % tesseractData.edges.length;
    }
    const edge = tesseractData.edges[sp.edgeIdx];
    const pA = projected[edge.a];
    const pB = projected[edge.b];
    const sx = pA.sx + (pB.sx - pA.sx) * sp.t;
    const sy = pA.sy + (pB.sy - pA.sy) * sp.t;
    const col = sp.seed < cyanBias * 0.55 ? COLORS.cyan : COLORS.sparkCore;
    const sz = 2.0 + 1.6 * act;
    ctx.fillStyle = hexAlpha(col, 0.55 + 0.45 * act);
    ctx.beginPath();
    ctx.arc(sx, sy, sz * 0.5, 0, Math.PI * 2);
    ctx.fill();
  }

  // 16 glowing vertex dots
  for (let i = 0; i < projected.length; i++) {
    const p = projected[i];
    const depth = Math.max(0.25, Math.min(1, (p.z + 1.4) * 0.38));
    const col = p.w < 0 ? COLORS.cyan : COLORS.amberHot;
    const rDot = (1.7 + 1.5 * p.wPersp) * p.k * 0.7;
    ctx.fillStyle = hexAlpha(col, depth * (0.5 + 0.48 * act));
    ctx.beginPath();
    ctx.arc(p.sx, p.sy, rDot, 0, Math.PI * 2);
    ctx.fill();
  }

  drawImpactWave(ctx, llmNode.x, llmNode.y, sphereR, neuralState, COLORS, hexAlpha, 1.42);
  drawLLMLabel(ctx, llmNode, phase, isThinking, "above", sphereR * 1.26 + 18);
  ctx.restore();
}

// ---------------------------------------------------------------------------
// 5. Neural Lattice — Frequency-2 Geodesic Icosphere + Synaptic Cascade
// ---------------------------------------------------------------------------
const geodesicData = (() => {
  const phi = (1 + Math.sqrt(5)) / 2;
  const rawVerts = [
    [-1, phi, 0], [1, phi, 0], [-1, -phi, 0], [1, -phi, 0],
    [0, -1, phi], [0, 1, phi], [0, -1, -phi], [0, 1, -phi],
    [phi, 0, -1], [phi, 0, 1], [-phi, 0, -1], [-phi, 0, 1],
  ].map(([x, y, z]) => {
    const l = Math.hypot(x, y, z);
    return [x / l, y / l, z / l];
  });

  const faces = [
    [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
    [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
    [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
  ];

  const verts = rawVerts.map((v) => ({ x: v[0], y: v[1], z: v[2], layer: 0 }));
  const midCache = new Map();
  const getMid = (a, b) => {
    const key = a < b ? `${a}:${b}` : `${b}:${a}`;
    if (midCache.has(key)) return midCache.get(key);
    const va = verts[a];
    const vb = verts[b];
    const mx = va.x + vb.x;
    const my = va.y + vb.y;
    const mz = va.z + vb.z;
    const l = Math.hypot(mx, my, mz) || 1;
    const idx = verts.length;
    verts.push({ x: mx / l, y: my / l, z: mz / l, layer: 0 });
    midCache.set(key, idx);
    return idx;
  };

  const edgeSet = new Set();
  const edges = [];
  const addEdge = (a, b, kind) => {
    const key = a < b ? `${a}:${b}` : `${b}:${a}`;
    if (edgeSet.has(key)) return;
    edgeSet.add(key);
    edges.push({ a: Math.min(a, b), b: Math.max(a, b), kind, seed: hash01(edges.length, 31) });
  };

  for (let f = 0; f < faces.length; f++) {
    const [a, b, c] = faces[f];
    const ab = getMid(a, b);
    const bc = getMid(b, c);
    const ca = getMid(c, a);
    const tris = [
      [a, ab, ca],
      [b, bc, ab],
      [c, ca, bc],
      [ab, bc, ca],
    ];
    for (const [t0, t1, t2] of tris) {
      addEdge(t0, t1, "outer");
      addEdge(t1, t2, "outer");
      addEdge(t2, t0, "outer");
    }
  }

  // 12 inner hidden-layer icosahedron nodes at radius 0.48
  const innerStart = verts.length;
  for (let i = 0; i < 12; i++) {
    const [x, y, z] = rawVerts[i];
    verts.push({ x: x * 0.48, y: y * 0.48, z: z * 0.48, layer: 1 });
  }
  // Connect each inner node to its 3 nearest outer nodes
  for (let i = 0; i < 12; i++) {
    const iv = verts[innerStart + i];
    const dists = [];
    for (let j = 0; j < innerStart; j++) {
      const ov = verts[j];
      const d = Math.hypot(iv.x - ov.x, iv.y - ov.y, iv.z - ov.z);
      dists.push({ j, d });
    }
    dists.sort((a, b) => a.d - b.d);
    for (let k = 0; k < 3; k++) {
      addEdge(innerStart + i, dists[k].j, "bridge");
    }
  }

  // Central nucleus connected to all 12 inner nodes
  const centerIdx = verts.length;
  verts.push({ x: 0, y: 0, z: 0, layer: 2 });
  for (let i = 0; i < 12; i++) {
    addEdge(centerIdx, innerStart + i, "core");
  }

  const adj = Array.from({ length: verts.length }, () => []);
  for (let i = 0; i < edges.length; i++) {
    adj[edges[i].a].push({ to: edges[i].b, edgeIdx: i });
    adj[edges[i].b].push({ to: edges[i].a, edgeIdx: i });
  }

  const nodeAct = new Float32Array(verts.length);
  return { verts, edges, adj, nodeAct, pulses: [], prevImpact: 0, lastAutoBurst: 0 };
})();

function spawnSynapticWave(startNodes, isCyanBias) {
  for (let s = 0; s < startNodes.length; s++) {
    const from = startNodes[s];
    geodesicData.nodeAct[from] = 1.0;
    const neighbors = geodesicData.adj[from];
    for (let n = 0; n < neighbors.length && geodesicData.pulses.length < 160; n++) {
      if (n > 2) break;
      const nb = neighbors[(n + s) % neighbors.length];
      geodesicData.pulses.push({
        from,
        to: nb.to,
        edgeIdx: nb.edgeIdx,
        t: 0,
        speed: 1.65 + hash01(from + n, 41) * 1.15,
        hopsLeft: 2,
        isCyan: Math.random() < isCyanBias,
      });
    }
  }
}

function drawNeuralGeodesic(ctx, llmNode, now, isThinking, dtScale, env) {
  const { COLORS, hexAlpha, neuralState, drag3D, cacheRatio, drawLLMLabel } = env;
  const phase = now * 0.001;
  const dtSec = (dtScale * 16.667) / 1000;
  const u = neuralState.thinkingRamp;
  const act = neuralState.activity;
  const sphereR = llmNode.r * 1.42;

  const yaw = neuralState.spinAngle * 0.55 + drag3D.rotY;
  const pitch = 0.28 + Math.sin(phase * 0.45) * 0.14 + drag3D.rotX;

  const projected = new Array(geodesicData.verts.length);
  for (let i = 0; i < geodesicData.verts.length; i++) {
    const v = geodesicData.verts[i];
    const r3 = rot3D(v.x, v.y, v.z, yaw, pitch);
    const pr = project3D(r3.x, r3.y, r3.z, llmNode.x, llmNode.y, sphereR * 1.02, 3.2);
    projected[i] = { ...pr, layer: v.layer };
  }

  // Trigger cascades on impact spike or periodic thinking beats from leftmost nodes facing AGY port
  const impactSpike = neuralState.impactPower > geodesicData.prevImpact + 0.18;
  geodesicData.prevImpact = neuralState.impactPower;
  const periodicDue = u > 0.12 && now - geodesicData.lastAutoBurst > 620 - 340 * u;

  if (impactSpike || periodicDue) {
    geodesicData.lastAutoBurst = now;
    const candidates = [];
    for (let i = 0; i < 42; i++) {
      candidates.push({ i, sx: projected[i].sx });
    }
    candidates.sort((a, b) => a.sx - b.sx);
    spawnSynapticWave([candidates[0].i, candidates[1].i, candidates[2].i], cacheRatio * 0.6);
  }

  // Decay node activations and advance synaptic pulses
  for (let i = 0; i < geodesicData.nodeAct.length; i++) {
    geodesicData.nodeAct[i] *= Math.pow(0.92, dtScale);
  }

  const nextPulses = [];
  for (let i = 0; i < geodesicData.pulses.length; i++) {
    const p = geodesicData.pulses[i];
    p.t += p.speed * dtSec * (1 + 1.1 * u);
    if (p.t >= 1) {
      geodesicData.nodeAct[p.to] = Math.min(1, geodesicData.nodeAct[p.to] + 0.95);
      if (p.hopsLeft > 0 && nextPulses.length < 150) {
        const neighbors = geodesicData.adj[p.to];
        const pick = neighbors[Math.floor(hash01(p.to + i, Math.floor(phase * 10)) * neighbors.length)];
        if (pick && pick.to !== p.from) {
          nextPulses.push({
            from: p.to,
            to: pick.to,
            edgeIdx: pick.edgeIdx,
            t: 0,
            speed: p.speed,
            hopsLeft: p.hopsLeft - 1,
            isCyan: p.isCyan,
          });
        }
      }
    } else {
      nextPulses.push(p);
    }
  }
  geodesicData.pulses = nextPulses;

  ctx.save();
  drawAura(ctx, llmNode.x, llmNode.y, sphereR, act, COLORS, hexAlpha, 1.62);

  // Draw wireframe edges
  const cyanMemThresh = cacheRatio * 0.65;
  for (let i = 0; i < geodesicData.edges.length; i++) {
    const e = geodesicData.edges[i];
    const pA = projected[e.a];
    const pB = projected[e.b];
    const avgZ = (pA.z + pB.z) * 0.5;
    const depth = Math.max(0.14, Math.min(1, (avgZ + 1.1) * 0.48));
    const edgeEnergy = Math.max(geodesicData.nodeAct[e.a], geodesicData.nodeAct[e.b]);
    const isMemPath = e.seed < cyanMemThresh;

    let col = isMemPath ? COLORS.cyan : COLORS.borderIdle;
    if (edgeEnergy > 0.25) {
      col = isMemPath ? COLORS.cyan : COLORS.amberHot;
    }
    const baseAlpha = isMemPath ? 0.16 + 0.18 * act : 0.10 + 0.08 * act;
    const alpha = Math.min(1, depth * (baseAlpha + edgeEnergy * 0.55));
    ctx.strokeStyle = hexAlpha(col, alpha);
    ctx.lineWidth = (e.kind === "core" ? 1.25 : 0.95) * ((pA.k + pB.k) * 0.5) * (1 + 0.6 * edgeEnergy);
    ctx.beginPath();
    ctx.moveTo(pA.sx, pA.sy);
    ctx.lineTo(pB.sx, pB.sy);
    ctx.stroke();
  }

  // Draw traveling synaptic pulse sparks along edges
  for (let i = 0; i < geodesicData.pulses.length; i++) {
    const p = geodesicData.pulses[i];
    const pA = projected[p.from];
    const pB = projected[p.to];
    const sx = pA.sx + (pB.sx - pA.sx) * p.t;
    const sy = pA.sy + (pB.sy - pA.sy) * p.t;
    const col = p.isCyan ? COLORS.cyan : COLORS.sparkCore;
    ctx.fillStyle = hexAlpha(col, 0.9);
    ctx.beginPath();
    ctx.arc(sx, sy, 2.2 * pA.k, 0, Math.PI * 2);
    ctx.fill();
  }

  // Draw node dots
  for (let i = 0; i < projected.length; i++) {
    const p = projected[i];
    const depth = Math.max(0.2, Math.min(1, (p.z + 1.1) * 0.48));
    const nAct = geodesicData.nodeAct[i];
    const col = nAct > 0.4 ? COLORS.sparkCore : p.layer >= 1 ? COLORS.amberHot : COLORS.cyan;
    const rDot = (p.layer === 2 ? 3.4 : p.layer === 1 ? 2.1 : 1.55) * p.k * (1 + 0.55 * nAct);
    ctx.fillStyle = hexAlpha(col, Math.min(1, depth * (0.35 + 0.35 * act + 0.7 * nAct)));
    ctx.beginPath();
    ctx.arc(p.sx, p.sy, rDot, 0, Math.PI * 2);
    ctx.fill();
  }

  drawImpactWave(ctx, llmNode.x, llmNode.y, sphereR, neuralState, COLORS, hexAlpha, 1.38);
  drawLLMLabel(ctx, llmNode, phase, isThinking, "above", sphereR * 1.22 + 18);
  ctx.restore();
}

// ---------------------------------------------------------------------------
// Dispatcher & Transient Reset
// ---------------------------------------------------------------------------
export function resetExtendedLLMStyleState() {
  geodesicData.pulses = [];
  geodesicData.nodeAct.fill(0);
  geodesicData.prevImpact = 0;
  geodesicData.lastAutoBurst = 0;
  resetMorphMatrixState();
}

const STYLE_RENDERERS = {
  "event-horizon": drawEventHorizon,
  "dyson-rings": drawDysonRings,
  "toroidal-flux": drawToroidalFlux,
  "tesseract-4d": drawTesseract4D,
  "neural-geodesic": drawNeuralGeodesic,
  "morph-matrix": drawMorphMatrix,
};

export function drawExtendedLLMStyle(styleId, ctx, llmNode, now, isThinking, dtScale, env) {
  const renderer = STYLE_RENDERERS[styleId];
  if (renderer) {
    renderer(ctx, llmNode, now, isThinking, dtScale, env);
  }
}
