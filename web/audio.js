// AGY Pulse — Zero-dependency Web Audio API procedural sound engine

const STORAGE_KEYS = {
  enabled: "agy-pulse.audioEnabled",
  preset: "agy-pulse.audioPreset",
  volume: "agy-pulse.audioVolume",
  waitAlert: "agy-pulse.waitAlert",
};

const VALID_PRESETS = new Set(["telemetry", "ambient", "notify"]);

const PAN_MAP = {
  user: -0.68,
  agy: -0.18,
  llm: 0.62,
  "tool:FS": -0.58,
  "tool:SHELL": -0.34,
  "tool:WEB": -0.10,
  "tool:SUBAGENT": 0.14,
  "tool:MCP": 0.38,
};

const MAX_VOICES = 10;

function readStorage(key, fallback) {
  try {
    const val = localStorage.getItem(key);
    return val === null ? fallback : val;
  } catch {
    return fallback;
  }
}

function writeStorage(key, val) {
  try {
    localStorage.setItem(key, String(val));
  } catch {
    // ignore storage errors
  }
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function normalizePreset(p) {
  return VALID_PRESETS.has(p) ? p : "telemetry";
}

function panForTarget(key) {
  return Object.prototype.hasOwnProperty.call(PAN_MAP, key) ? PAN_MAP[key] : 0;
}

/**
 * Create a Web Audio API telemetry synthesizer bound to AGY Pulse events.
 */
export function createPulseAudio() {
  const savedVol = parseFloat(readStorage(STORAGE_KEYS.volume, "0.55"));
  const state = {
    enabled: readStorage(STORAGE_KEYS.enabled, "0") === "1",
    preset: normalizePreset(readStorage(STORAGE_KEYS.preset, "telemetry")),
    volume: Number.isFinite(savedVol) ? clamp(savedVol, 0, 1) : 0.55,
    waitAlert: readStorage(STORAGE_KEYS.waitAlert, "1") !== "0",
    backgrounded: typeof document !== "undefined" ? Boolean(document.hidden) : false,
  };

  const waitLoop = {
    active: false,
    timerId: null,
    cycles: 0,
    intervalMs: 4500,
    maxCycles: 40,
  };

  let ctx = null;
  let masterGain = null;
  let compressor = null;
  let echoInput = null;
  let echoWetGain = null;
  let drone = null;
  let activeVoices = 0;
  let noiseBuffer = null;
  const lastPlayedAt = new Map();

  function ensureGraph() {
    if (ctx) return ctx;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;

    try {
      ctx = new AudioCtx();
    } catch {
      ctx = null;
      return null;
    }

    compressor = ctx.createDynamicsCompressor();
    compressor.threshold.setValueAtTime(-14, ctx.currentTime);
    compressor.knee.setValueAtTime(18, ctx.currentTime);
    compressor.ratio.setValueAtTime(6, ctx.currentTime);
    compressor.attack.setValueAtTime(0.004, ctx.currentTime);
    compressor.release.setValueAtTime(0.12, ctx.currentTime);

    masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(state.volume, ctx.currentTime);
    masterGain.connect(compressor);
    compressor.connect(ctx.destination);

    // Subtle synthetic echo bus (used gently in ambient preset and WEB sonar ping)
    const delay = ctx.createDelay(0.5);
    delay.delayTime.setValueAtTime(0.14, ctx.currentTime);
    const echoFilter = ctx.createBiquadFilter();
    echoFilter.type = "lowpass";
    echoFilter.frequency.setValueAtTime(2200, ctx.currentTime);
    const feedback = ctx.createGain();
    feedback.gain.setValueAtTime(0.22, ctx.currentTime);
    echoWetGain = ctx.createGain();
    echoWetGain.gain.setValueAtTime(0.18, ctx.currentTime);

    echoInput = ctx.createGain();
    echoInput.gain.setValueAtTime(1, ctx.currentTime);
    echoInput.connect(delay);
    delay.connect(echoFilter);
    echoFilter.connect(feedback);
    feedback.connect(delay);
    echoFilter.connect(echoWetGain);
    echoWetGain.connect(masterGain);

    return ctx;
  }

  function ensureDrone() {
    if (!ctx || !masterGain) return null;
    if (drone) return drone;

    const now = ctx.currentTime;
    const osc1 = ctx.createOscillator();
    osc1.type = "sine";
    osc1.frequency.setValueAtTime(130.81, now); // C3

    const osc2 = ctx.createOscillator();
    osc2.type = "triangle";
    osc2.frequency.setValueAtTime(196.0, now); // G3
    osc2.detune.setValueAtTime(3, now);

    const osc2Gain = ctx.createGain();
    osc2Gain.gain.setValueAtTime(0.45, now);

    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(220, now);
    filter.Q.setValueAtTime(0.7, now);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, now);

    const panner = createPanner(ctx, 0.45);

    osc1.connect(filter);
    osc2.connect(osc2Gain);
    osc2Gain.connect(filter);
    filter.connect(gain);
    gain.connect(panner);
    panner.connect(masterGain);

    osc1.start(now);
    osc2.start(now);

    drone = { osc1, osc2, filter, gain };
    return drone;
  }

  function fadeDroneOff() {
    if (!drone || !ctx) return;
    drone.gain.gain.setTargetAtTime(0, ctx.currentTime, 0.08);
  }

  function createPanner(audioCtx, pan) {
    const clamped = clamp(pan, -0.8, 0.8);
    if (typeof audioCtx.createStereoPanner === "function") {
      const node = audioCtx.createStereoPanner();
      node.pan.setValueAtTime(clamped, audioCtx.currentTime);
      return node;
    }
    const fallback = audioCtx.createGain();
    fallback.gain.setValueAtTime(1, audioCtx.currentTime);
    return fallback;
  }

  function getNoiseBuffer() {
    if (!ctx) return null;
    if (noiseBuffer) return noiseBuffer;
    const len = Math.max(1, Math.floor(ctx.sampleRate * 0.06));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    noiseBuffer = buf;
    return noiseBuffer;
  }

  function unlock() {
    const audioCtx = ensureGraph();
    if (!audioCtx) return Promise.resolve(false);
    if (audioCtx.state === "suspended" && typeof audioCtx.resume === "function") {
      return audioCtx
        .resume()
        .then(() => audioCtx.state === "running")
        .catch(() => false);
    }
    return Promise.resolve(audioCtx.state === "running");
  }

  function shouldPlay(kind, force = false) {
    if (!ctx || ctx.state !== "running") return false;
    if (force) return true;
    if (!state.enabled) return false;
    const isCritical = kind === "turn_complete" || kind === "tool_error" || kind === "waiting_user";
    if (isCritical) return true;
    if (state.backgrounded) return false;
    return state.preset !== "notify";
  }

  function canTrigger(throttleKey, cooldownMs = 65) {
    if (activeVoices >= MAX_VOICES) return false;
    const nowMs = performance.now();
    const prev = lastPlayedAt.get(throttleKey) || 0;
    if (nowMs - prev < cooldownMs) return false;
    lastPlayedAt.set(throttleKey, nowMs);
    return true;
  }

  function trackVoice(sourceNode) {
    activeVoices++;
    sourceNode.onended = () => {
      activeVoices = Math.max(0, activeVoices - 1);
    };
  }

  function playTone({
    freq,
    endFreq = null,
    type = "sine",
    startTime = null,
    attack = 0.005,
    decay = 0.1,
    peak = 0.14,
    pan = 0,
    filterType = null,
    filterFreq = 2400,
    endFilterFreq = null,
    filterQ = 1,
    echoSend = 0,
    detune = 0,
    countVoice = true,
  }) {
    if (!ctx || !masterGain) return null;
    if (countVoice && activeVoices >= MAX_VOICES) return null;

    const t0 = startTime !== null ? startTime : ctx.currentTime;
    const dur = Math.max(0.02, attack + decay);
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, freq), t0);
    if (endFreq !== null && endFreq !== freq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), t0 + dur);
    }
    if (detune) {
      osc.detune.setValueAtTime(detune, t0);
    }

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.linearRampToValueAtTime(Math.max(0.0002, peak), t0 + attack);
    env.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

    const panner = createPanner(ctx, pan);
    let head = osc;

    if (filterType) {
      const flt = ctx.createBiquadFilter();
      flt.type = filterType;
      flt.Q.setValueAtTime(filterQ, t0);
      flt.frequency.setValueAtTime(Math.max(40, filterFreq), t0);
      if (endFilterFreq !== null && endFilterFreq !== filterFreq) {
        flt.frequency.exponentialRampToValueAtTime(Math.max(40, endFilterFreq), t0 + dur);
      }
      head.connect(flt);
      head = flt;
    }

    head.connect(env);
    env.connect(panner);
    panner.connect(masterGain);

    const wet = echoSend > 0 ? echoSend : state.preset === "ambient" ? 0.14 : 0;
    if (wet > 0 && echoInput) {
      const sendGain = ctx.createGain();
      sendGain.gain.setValueAtTime(wet, t0);
      panner.connect(sendGain);
      sendGain.connect(echoInput);
    }

    if (countVoice) trackVoice(osc);
    osc.start(t0);
    osc.stop(t0 + dur + 0.015);
    return osc;
  }

  function playNoiseClick({ pan = 0, duration = 0.02, cutoff = 3200, peak = 0.06 }) {
    if (!ctx || !masterGain || activeVoices >= MAX_VOICES) return;
    const buf = getNoiseBuffer();
    if (!buf) return;
    const t0 = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = buf;

    const flt = ctx.createBiquadFilter();
    flt.type = "highpass";
    flt.frequency.setValueAtTime(cutoff, t0);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.linearRampToValueAtTime(peak, t0 + 0.002);
    env.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);

    const panner = createPanner(ctx, pan);
    src.connect(flt);
    flt.connect(env);
    env.connect(panner);
    panner.connect(masterGain);

    trackVoice(src);
    src.start(t0);
    src.stop(t0 + duration + 0.005);
  }

  function playUnlockCue() {
    if (!ctx || ctx.state !== "running") return;
    const t0 = ctx.currentTime;
    playTone({ freq: 523.25, type: "sine", startTime: t0, attack: 0.004, decay: 0.08, peak: 0.11, pan: -0.12 });
    playTone({ freq: 783.99, type: "sine", startTime: t0 + 0.055, attack: 0.004, decay: 0.12, peak: 0.1, pan: 0.12 });
  }

  function clearWaitTimer() {
    if (waitLoop.timerId !== null) {
      clearTimeout(waitLoop.timerId);
      waitLoop.timerId = null;
    }
  }

  function scheduleNextWaitTick(delayMs) {
    clearWaitTimer();
    if (!waitLoop.active || waitLoop.cycles >= waitLoop.maxCycles) {
      return;
    }
    waitLoop.timerId = setTimeout(() => {
      waitLoop.timerId = null;
      if (!waitLoop.active || waitLoop.cycles >= waitLoop.maxCycles) {
        return;
      }
      if (!state.enabled || !state.waitAlert) {
        return;
      }
      playWaitingBeep();
      waitLoop.cycles++;
      if (waitLoop.active && waitLoop.cycles < waitLoop.maxCycles) {
        scheduleNextWaitTick(waitLoop.intervalMs);
      }
    }, Math.max(50, delayMs));
  }

  function setEnabled(enabled, { playCue = false } = {}) {
    state.enabled = Boolean(enabled);
    writeStorage(STORAGE_KEYS.enabled, state.enabled ? "1" : "0");

    if (!state.enabled) {
      fadeDroneOff();
      clearWaitTimer();
      return Promise.resolve(false);
    }

    return unlock().then((ok) => {
      if (ok && playCue && state.enabled) {
        playUnlockCue();
      }
      if (ok && state.enabled && state.waitAlert && waitLoop.active && waitLoop.timerId === null && waitLoop.cycles < waitLoop.maxCycles) {
        scheduleNextWaitTick(350);
      }
      return ok;
    });
  }

  function setWaitAlertEnabled(enabled) {
    state.waitAlert = Boolean(enabled);
    writeStorage(STORAGE_KEYS.waitAlert, state.waitAlert ? "1" : "0");
    if (!state.waitAlert) {
      clearWaitTimer();
    } else if (state.enabled && waitLoop.active && waitLoop.timerId === null && waitLoop.cycles < waitLoop.maxCycles) {
      unlock().then((ok) => {
        if (ok && state.enabled && state.waitAlert && waitLoop.active && waitLoop.timerId === null) {
          scheduleNextWaitTick(250);
        }
      });
    }
    return state.waitAlert;
  }

  function setPreset(preset) {
    const next = normalizePreset(preset);
    state.preset = next;
    writeStorage(STORAGE_KEYS.preset, next);
    if (next !== "ambient") {
      fadeDroneOff();
    }
    return next;
  }

  function setVolume(vol) {
    const num = Number(vol);
    state.volume = Number.isFinite(num) ? clamp(num, 0, 1) : state.volume;
    writeStorage(STORAGE_KEYS.volume, state.volume.toFixed(2));
    if (ctx && masterGain) {
      masterGain.gain.setTargetAtTime(state.volume, ctx.currentTime, 0.015);
    }
    return state.volume;
  }

  function setBackgrounded(hidden) {
    state.backgrounded = Boolean(hidden);
    if (state.backgrounded) {
      fadeDroneOff();
    }
  }

  function getState() {
    return {
      enabled: state.enabled,
      preset: state.preset,
      volume: state.volume,
      waitAlert: state.waitAlert,
      backgrounded: state.backgrounded,
    };
  }

  function playUserSend({ force = false } = {}) {
    if (!shouldPlay("user_send", force) || !canTrigger("user_send", 65)) return;
    playTone({
      freq: 330,
      endFreq: 587,
      type: "sine",
      attack: 0.005,
      decay: 0.09,
      peak: 0.13,
      pan: panForTarget("user"),
    });
  }

  function playLlmImpact({ soft = false, force = false } = {}) {
    if (!shouldPlay("llm_impact", force) || !canTrigger("llm_impact", 65)) return;
    const pan = panForTarget("llm");
    const t0 = ctx.currentTime;
    const basePeak = soft ? 0.06 : 0.11;
    playTone({
      freq: 660,
      endFreq: 640,
      type: "triangle",
      startTime: t0,
      attack: 0.004,
      decay: 0.105,
      peak: basePeak,
      pan,
      filterType: "lowpass",
      filterFreq: 2100,
    });
    playTone({
      freq: 990,
      type: "sine",
      startTime: t0,
      attack: 0.003,
      decay: 0.085,
      peak: basePeak * 0.55,
      pan,
      countVoice: false,
    });
  }

  function playLlmTurn({ hasCache = false, cacheRatio = 0, outputTokens = 0, force = false } = {}) {
    if (!shouldPlay("llm_turn", force) || !canTrigger("llm_turn", 65)) return;
    const pan = panForTarget("llm");
    const t0 = ctx.currentTime;
    const extraDecay = clamp((outputTokens || 0) / 1000, 0, 1) * 0.06;

    if (hasCache) {
      const ratio = clamp(cacheRatio || 0.35, 0, 1);
      const cutoff = 1800 + ratio * 2600;
      const decay = 0.22 + extraDecay;
      playTone({
        freq: 880,
        type: "sine",
        startTime: t0,
        attack: 0.005,
        decay,
        peak: 0.12,
        pan,
        filterType: "lowpass",
        filterFreq: cutoff,
      });
      playTone({
        freq: 1318.51, // E6 fifth
        type: "sine",
        startTime: t0 + 0.018,
        attack: 0.005,
        decay: decay * 0.9,
        peak: 0.06 + ratio * 0.04,
        pan,
        filterType: "lowpass",
        filterFreq: cutoff,
        countVoice: false,
      });
      if (ratio > 0.45) {
        playTone({
          freq: 1975.53, // B6 ninth shimmer
          type: "sine",
          startTime: t0 + 0.036,
          attack: 0.005,
          decay: decay * 0.75,
          peak: 0.035 * ratio,
          pan,
          countVoice: false,
        });
      }
    } else {
      const decay = 0.2 + extraDecay;
      playTone({
        freq: 587.33, // D5
        type: "triangle",
        startTime: t0,
        attack: 0.008,
        decay,
        peak: 0.11,
        pan,
        filterType: "lowpass",
        filterFreq: 1700,
      });
      playTone({
        freq: 440, // A4 warm fifth below
        type: "sine",
        startTime: t0 + 0.012,
        attack: 0.008,
        decay: decay * 0.9,
        peak: 0.075,
        pan,
        countVoice: false,
      });
    }
  }

  function playToolDispatch(category, { force = false } = {}) {
    const cat = category || "MCP";
    if (!shouldPlay("tool_dispatch", force) || !canTrigger(`tool_dispatch:${cat}`, 65)) return;
    const pan = panForTarget(`tool:${cat}`);
    const t0 = ctx.currentTime;

    switch (cat) {
      case "FS":
        playTone({
          freq: 1480,
          endFreq: 1040,
          type: "triangle",
          startTime: t0,
          attack: 0.002,
          decay: 0.052,
          peak: 0.095,
          pan,
          filterType: "highpass",
          filterFreq: 650,
        });
        playNoiseClick({ pan, duration: 0.02, cutoff: 3400, peak: 0.045 });
        break;
      case "SHELL":
        playTone({
          freq: 215,
          endFreq: 125,
          type: "triangle",
          startTime: t0,
          attack: 0.003,
          decay: 0.092,
          peak: 0.15,
          pan,
          filterType: "lowpass",
          filterFreq: 950,
        });
        playTone({
          freq: 110,
          endFreq: 85,
          type: "sine",
          startTime: t0,
          attack: 0.003,
          decay: 0.09,
          peak: 0.1,
          pan,
          countVoice: false,
        });
        break;
      case "WEB":
        playTone({
          freq: 880,
          endFreq: 1240,
          type: "sine",
          startTime: t0,
          attack: 0.005,
          decay: 0.135,
          peak: 0.11,
          pan,
          echoSend: 0.28,
        });
        break;
      case "SUBAGENT":
        playTone({
          freq: 659.25, // E5
          type: "sine",
          startTime: t0,
          attack: 0.004,
          decay: 0.09,
          peak: 0.105,
          pan: clamp(pan - 0.08, -0.8, 0.8),
        });
        playTone({
          freq: 987.77, // B5
          type: "sine",
          startTime: t0 + 0.045,
          attack: 0.004,
          decay: 0.105,
          peak: 0.095,
          pan: clamp(pan + 0.08, -0.8, 0.8),
          countVoice: false,
        });
        break;
      default: {
        // MCP: subtle FM metallic bell
        if (activeVoices >= MAX_VOICES) return;
        const carrier = ctx.createOscillator();
        const mod = ctx.createOscillator();
        const modGain = ctx.createGain();
        const env = ctx.createGain();
        const panner = createPanner(ctx, pan);

        carrier.type = "sine";
        carrier.frequency.setValueAtTime(698.46, t0);
        mod.type = "sine";
        mod.frequency.setValueAtTime(1396.9, t0);
        modGain.gain.setValueAtTime(120, t0);
        modGain.gain.exponentialRampToValueAtTime(8, t0 + 0.11);

        env.gain.setValueAtTime(0.0001, t0);
        env.gain.linearRampToValueAtTime(0.11, t0 + 0.004);
        env.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.12);

        mod.connect(modGain);
        modGain.connect(carrier.frequency);
        carrier.connect(env);
        env.connect(panner);
        panner.connect(masterGain);

        trackVoice(carrier);
        mod.start(t0);
        carrier.start(t0);
        mod.stop(t0 + 0.135);
        carrier.stop(t0 + 0.135);
        break;
      }
    }
  }

  function playToolReturn({ category = "MCP", isError = false, durationMs = 0, force = false } = {}) {
    const cat = category || "MCP";
    if (isError) {
      if (!shouldPlay("tool_error", force) || !canTrigger(`tool_error:${cat}`, 240)) return;
      const pan = panForTarget("agy");
      const t0 = ctx.currentTime;
      playTone({
        freq: 311.13, // Eb4
        type: "sawtooth",
        startTime: t0,
        attack: 0.005,
        decay: 0.085,
        peak: 0.12,
        pan,
        filterType: "lowpass",
        filterFreq: 900,
      });
      playTone({
        freq: 293.66, // D4
        type: "triangle",
        startTime: t0 + 0.095,
        attack: 0.005,
        decay: 0.15,
        peak: 0.13,
        pan,
        filterType: "lowpass",
        filterFreq: 860,
        countVoice: false,
      });
      return;
    }

    if (!shouldPlay("tool_return", force) || !canTrigger(`tool_return:${cat}`, 380)) return;
    const baseFreq = durationMs > 500 ? 440 : 523.25;
    const endFreq = durationMs > 500 ? 554.37 : 659.25;
    playTone({
      freq: baseFreq,
      endFreq,
      type: "sine",
      attack: 0.004,
      decay: 0.072,
      peak: 0.085,
      pan: panForTarget(`tool:${cat}`),
    });
  }

  function playTurnComplete({ force = false } = {}) {
    if (!shouldPlay("turn_complete", force) || !canTrigger("turn_complete", 1200)) return;
    const t0 = ctx.currentTime;
    const notes = [
      { freq: 523.25, delay: 0, pan: -0.18, peak: 0.11 }, // C5
      { freq: 783.99, delay: 0.065, pan: -0.35, peak: 0.1 }, // G5
      { freq: 1174.66, delay: 0.13, pan: -0.52, peak: 0.09 }, // D6
    ];
    for (let i = 0; i < notes.length; i++) {
      const n = notes[i];
      playTone({
        freq: n.freq,
        type: "sine",
        startTime: t0 + n.delay,
        attack: 0.006,
        decay: 0.32,
        peak: n.peak,
        pan: n.pan,
        echoSend: state.preset === "ambient" ? 0.2 : 0.08,
        countVoice: i === 0,
      });
    }
  }

  function playNeuralSurge({ force = false } = {}) {
    if (!shouldPlay("neural_surge", force) || !canTrigger("neural_surge", 90)) return;
    const t0 = ctx.currentTime;
    const pan = panForTarget("llm");
    playTone({
      freq: 260,
      endFreq: 740,
      type: "triangle",
      startTime: t0,
      attack: 0.01,
      decay: 0.18,
      peak: 0.12,
      pan,
      filterType: "bandpass",
      filterFreq: 420,
      endFilterFreq: 1300,
      filterQ: 1.8,
      echoSend: 0.18,
    });
    playTone({
      freq: 1046.5,
      endFreq: 1318.5,
      type: "sine",
      startTime: t0 + 0.02,
      attack: 0.01,
      decay: 0.16,
      peak: 0.055,
      pan,
      countVoice: false,
    });
  }

  function updateThinkingAmbient(thinkingRamp, isThinking) {
    if (!ctx || ctx.state !== "running") return;
    const active = state.enabled && state.preset === "ambient" && !state.backgrounded && isThinking;
    if (!active) {
      fadeDroneOff();
      return;
    }

    const d = ensureDrone();
    if (!d) return;
    const ramp = clamp(Number(thinkingRamp) || 0, 0, 1);
    const now = ctx.currentTime;
    d.gain.gain.setTargetAtTime(0.042 * ramp, now, 0.14);
    d.filter.frequency.setTargetAtTime(220 + 300 * ramp, now, 0.14);
  }

  function playWaitingBeep({ force = false } = {}) {
    if (!shouldPlay("waiting_user", force)) return;
    if (!force && !canTrigger("waiting_user", 900)) return;
    const t0 = ctx.currentTime;
    // Calm, warm, unhurried 3-pulse "嘟—嘟—嘟↗" motif
    playTone({
      freq: 620,
      type: "sine",
      startTime: t0,
      attack: 0.008,
      decay: 0.115,
      peak: 0.13,
      pan: -0.25,
      filterType: "lowpass",
      filterFreq: 1800,
    });
    playTone({
      freq: 1240,
      type: "triangle",
      startTime: t0,
      attack: 0.006,
      decay: 0.09,
      peak: 0.022,
      pan: -0.25,
      countVoice: false,
    });

    playTone({
      freq: 620,
      type: "sine",
      startTime: t0 + 0.2,
      attack: 0.008,
      decay: 0.115,
      peak: 0.13,
      pan: -0.18,
      filterType: "lowpass",
      filterFreq: 1800,
      countVoice: false,
    });

    playTone({
      freq: 740,
      type: "sine",
      startTime: t0 + 0.4,
      attack: 0.008,
      decay: 0.165,
      peak: 0.14,
      pan: -0.1,
      filterType: "lowpass",
      filterFreq: 2000,
      echoSend: 0.1,
      countVoice: false,
    });
    playTone({
      freq: 1480,
      type: "triangle",
      startTime: t0 + 0.4,
      attack: 0.006,
      decay: 0.12,
      peak: 0.024,
      pan: -0.1,
      countVoice: false,
    });
  }

  function setWaitingAlert(active, { initialDelayMs = 400, intervalMs = 4500, maxCycles = 40 } = {}) {
    if (!active) {
      waitLoop.active = false;
      waitLoop.cycles = 0;
      clearWaitTimer();
      return;
    }
    waitLoop.intervalMs = Math.max(1000, Number(intervalMs) || 4500);
    waitLoop.maxCycles = Math.max(1, Number(maxCycles) || 40);
    if (waitLoop.active) {
      return;
    }
    waitLoop.active = true;
    waitLoop.cycles = 0;
    if (state.enabled && state.waitAlert) {
      scheduleNextWaitTick(initialDelayMs);
    }
  }

  function playPreview() {
    return unlock().then((ok) => {
      if (!ok || !ctx) return false;
      // Temporarily raise master gain if user set volume to 0? Respect current volume,
      // but if muted via toggle, audition still plays via force=true.
      if (state.preset === "notify") {
        playTurnComplete({ force: true });
        return true;
      }

      playUserSend({ force: true });
      setTimeout(() => {
        playLlmTurn({ hasCache: true, cacheRatio: 0.78, outputTokens: 320, force: true });
      }, 210);
      setTimeout(() => {
        playTurnComplete({ force: true });
      }, 480);
      return true;
    });
  }

  return {
    getState,
    unlock,
    setEnabled,
    setWaitAlertEnabled,
    setPreset,
    setVolume,
    setBackgrounded,
    playPreview,
    playUserSend,
    playLlmImpact,
    playLlmTurn,
    playToolDispatch,
    playToolReturn,
    playTurnComplete,
    playNeuralSurge,
    playWaitingBeep,
    setWaitingAlert,
    updateThinkingAmbient,
  };
}
