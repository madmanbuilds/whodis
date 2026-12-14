export const VOICE_FILTERS = [
  { id: "anon", label: "Witness", emoji: "🕵️", desc: "Masked deep carrier" },
  { id: "ghost", label: "Whisper", emoji: "👻", desc: "Zero-pitch ghost" },
  { id: "robot", label: "Cyborg", emoji: "🤖", desc: "Crisp synth voice" },
  { id: "chipmunk", label: "Gremlin", emoji: "🐿️", desc: "Extreme squeak" }
];

const TARGET_SAMPLE_RATE = 22050;
let sharedAudioCtx = null;

function getAudioContext() {
  if (!sharedAudioCtx) {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    sharedAudioCtx = new AudioCtx();
  }
  if (sharedAudioCtx.state === "suspended") {
    sharedAudioCtx.resume();
  }
  return sharedAudioCtx;
}

export function getSupportedMimeType() {
  const candidates = [
    "audio/mp4",
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/ogg;codecs=opus"
  ];
  if (typeof MediaRecorder === "undefined") return "";
  for (const type of candidates) {
    if (MediaRecorder.isTypeSupported(type)) return type;
  }
  return "";
}

function makeRectifierCurve() {
  const samples = 1025;
  const curve = new Float32Array(samples);
  for (let i = 0; i < samples; i++) {
    const x = i / 512 - 1;
    curve[i] = Math.abs(x);
  }
  return curve;
}

function createNoiseBuffer(ctx, durationSeconds) {
  const length = Math.max(1, Math.floor(ctx.sampleRate * durationSeconds));
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  return buffer;
}

// Flat-spectrum harmonic wavetable so vocoder stays loud and intelligible up to 6kHz
function createBrightHarmonicWavetable(ctx, harmonics = 44, tilt = 0.32) {
  const size = 2048;
  const buffer = ctx.createBuffer(1, size, ctx.sampleRate);
  const data = buffer.getChannelData(0);

  for (let k = 1; k <= harmonics; k++) {
    const weight = 1 / Math.pow(k, tilt);
    const phase = Math.sin(k * 12.9898) * 43758.5453;
    for (let i = 0; i < size; i++) {
      data[i] += weight * Math.sin((2 * Math.PI * k * i) / size + phase);
    }
  }

  let peak = 0;
  for (let i = 0; i < size; i++) {
    const a = Math.abs(data[i]);
    if (a > peak) peak = a;
  }
  if (peak > 0) {
    const scale = 0.85 / peak;
    for (let i = 0; i < size; i++) data[i] *= scale;
  }
  return buffer;
}

function normalizeChannel(samples, targetPeak = 0.92) {
  let max = 0;
  for (let i = 0; i < samples.length; i++) {
    const abs = Math.abs(samples[i]);
    if (abs > max) max = abs;
  }
  if (max < 0.001) return samples;
  const scale = targetPeak / max;
  const out = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    out[i] = Math.max(-1, Math.min(1, samples[i] * scale));
  }
  return out;
}

function softLevelSpeech(samples) {
  const out = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    out[i] = Math.tanh(samples[i] * 2.2);
  }
  return normalizeChannel(out, 0.92);
}

// YIN pitch estimator to calibrate male/female vocal tract equalization
function estimateMedianPitchHz(samples, sampleRate) {
  const frameSize = 512;
  const minLag = Math.floor(sampleRate / 340);
  const maxLag = Math.floor(sampleRate / 70);
  const needed = frameSize + maxLag + 2;
  if (samples.length < needed) return 150;

  const numProbes = 36;
  const usable = samples.length - needed;
  const step = Math.max(1, Math.floor(usable / numProbes));
  const detected = [];
  const diff = new Float32Array(maxLag + 1);
  const cmndf = new Float32Array(maxLag + 1);

  for (let start = 0; start < usable; start += step) {
    let energy = 0;
    for (let i = 0; i < frameSize; i++) {
      const v = samples[start + i];
      energy += v * v;
    }
    if (Math.sqrt(energy / frameSize) < 0.025) continue;

    diff[0] = 0;
    let runningSum = 0;
    cmndf[0] = 1;

    for (let tau = 1; tau <= maxLag; tau++) {
      let sum = 0;
      for (let i = 0; i < frameSize; i += 2) {
        const d = samples[start + i] - samples[start + i + tau];
        sum += d * d;
      }
      diff[tau] = sum;
      runningSum += sum;
      cmndf[tau] = runningSum > 0 ? (diff[tau] * tau) / runningSum : 1;
    }

    let bestTau = -1;
    for (let tau = minLag; tau <= maxLag; tau++) {
      if (cmndf[tau] < 0.22) {
        while (tau + 1 <= maxLag && cmndf[tau + 1] < cmndf[tau]) tau++;
        bestTau = tau;
        break;
      }
    }

    if (bestTau > 0) {
      const hz = sampleRate / bestTau;
      if (hz >= 75 && hz <= 330) detected.push(hz);
    }
  }

  if (detected.length < 3) return 150;
  detected.sort((a, b) => a - b);
  return detected[Math.floor(detected.length / 2)];
}

function wsolaTimeStretch(input, stretchFactor) {
  if (Math.abs(stretchFactor - 1) < 0.03) return input;
  const N = 1024;
  const Hs = 512;
  const searchRadius = 128;
  if (input.length < N * 2) return input;

  const outLen = Math.max(N, Math.floor(input.length * stretchFactor));
  const output = new Float32Array(outLen);
  const norm = new Float32Array(outLen);
  const win = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    win[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (N - 1)));
  }

  for (let i = 0; i < N; i++) {
    output[i] += input[i] * win[i];
    norm[i] += win[i];
  }

  const Ha = Hs / stretchFactor;
  let prevInPos = 0;
  let frameIdx = 1;

  while (true) {
    const outPos = frameIdx * Hs;
    if (outPos + N > outLen) break;

    const targetIn = Math.round(frameIdx * Ha);
    if (targetIn + N >= input.length) break;

    const refStart = prevInPos + Hs;
    let bestCand = targetIn;

    if (refStart + Hs < input.length) {
      let bestScore = -Infinity;
      const minCand = Math.max(0, targetIn - searchRadius);
      const maxCand = Math.min(input.length - N, targetIn + searchRadius);

      for (let cand = minCand; cand <= maxCand; cand += 4) {
        let score = 0;
        for (let i = 0; i < Hs; i += 2) {
          score += input[refStart + i] * input[cand + i];
        }
        if (score > bestScore) {
          bestScore = score;
          bestCand = cand;
        }
      }
    }

    for (let i = 0; i < N; i++) {
      output[outPos + i] += input[bestCand + i] * win[i];
      norm[outPos + i] += win[i];
    }

    prevInPos = bestCand;
    frameIdx++;
  }

  for (let i = 0; i < outLen; i++) {
    if (norm[i] > 0.05) output[i] /= norm[i];
  }
  return output;
}

function resampleLinear(input, speed) {
  const outLen = Math.max(1, Math.floor(input.length / speed));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const pos = i * speed;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const s0 = input[idx] || 0;
    const s1 = input[idx + 1] !== undefined ? input[idx + 1] : s0;
    out[i] = s0 + (s1 - s0) * frac;
  }
  return out;
}

async function decodeToMono22k(rawBlob) {
  const ctx = getAudioContext();
  const arrayBuffer = await rawBlob.arrayBuffer();
  const decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));

  const frameCount = Math.max(1, Math.ceil(decoded.duration * TARGET_SAMPLE_RATE));
  const OfflineCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const offline = new OfflineCtx(1, frameCount, TARGET_SAMPLE_RATE);

  const src = offline.createBufferSource();
  src.buffer = decoded;
  src.connect(offline.destination);
  src.start(0);

  const rendered = await offline.startRendering();
  return normalizeChannel(rendered.getChannelData(0), 0.92);
}

function bufferFromMono(ctx, samples) {
  const buf = ctx.createBuffer(1, samples.length, TARGET_SAMPLE_RATE);
  buf.getChannelData(0).set(samples);
  return buf;
}

// 18-band HD formant-locking vocoder: erases pitch & gender while keeping words crisp
async function renderHdVocoder(monoSamples, mode, detectedHz) {
  const leveled = softLevelSpeech(monoSamples);
  const duration = leveled.length / TARGET_SAMPLE_RATE + 0.1;
  const frameCount = Math.ceil(duration * TARGET_SAMPLE_RATE);
  const OfflineCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const offline = new OfflineCtx(1, frameCount, TARGET_SAMPLE_RATE);

  const voiceSrc = offline.createBufferSource();
  voiceSrc.buffer = bufferFromMono(offline, leveled);

  // Pre-emphasize speech so vowels & consonants open the high bands cleanly
  const voiceHP = offline.createBiquadFilter();
  voiceHP.type = "highpass";
  voiceHP.frequency.value = 120;

  const voicePre = offline.createBiquadFilter();
  voicePre.type = "highshelf";
  voicePre.frequency.value = 950;
  voicePre.gain.value = 11;

  voiceSrc.connect(voiceHP);
  voiceHP.connect(voicePre);

  // Build carrier source per disguise mode
  const carrierMix = offline.createGain();
  carrierMix.gain.value = 1.0;

  const baseFreqOfTable = TARGET_SAMPLE_RATE / 2048; // ~10.766 Hz
  const harmonicBuf = createBrightHarmonicWavetable(offline, 44, 0.3);

  const startNodes = [voiceSrc];

  if (mode === "anon") {
    // Deep 86 Hz masked witness carrier with subtle organic pitch drift
    const car = offline.createBufferSource();
    car.buffer = harmonicBuf;
    car.loop = true;
    car.playbackRate.value = 86 / baseFreqOfTable;

    const lfo = offline.createOscillator();
    lfo.frequency.value = 2.4;
    const lfoGain = offline.createGain();
    lfoGain.gain.value = 0.22;
    lfo.connect(lfoGain);
    lfoGain.connect(car.playbackRate);

    const carGain = offline.createGain();
    carGain.gain.value = 0.82;
    car.connect(carGain);
    carGain.connect(carrierMix);

    // Light breath layer keeps unvoiced sounds natural
    const noise = offline.createBufferSource();
    noise.buffer = createNoiseBuffer(offline, duration);
    const nHP = offline.createBiquadFilter();
    nHP.type = "highpass";
    nHP.frequency.value = 1700;
    const nGain = offline.createGain();
    nGain.gain.value = 0.28;
    noise.connect(nHP);
    nHP.connect(nGain);
    nGain.connect(carrierMix);

    startNodes.push(car, lfo, noise);
  } else if (mode === "ghost") {
    // 100% unvoiced breath noise -> zero vocal-cord pitch, impossible to tell gender
    const noise = offline.createBufferSource();
    noise.buffer = createNoiseBuffer(offline, duration);

    const nHP = offline.createBiquadFilter();
    nHP.type = "highpass";
    nHP.frequency.value = 220;

    const nLP = offline.createBiquadFilter();
    nLP.type = "lowpass";
    nLP.frequency.value = 6200;

    const nGain = offline.createGain();
    nGain.gain.value = 1.15;

    noise.connect(nHP);
    nHP.connect(nLP);
    nLP.connect(nGain);
    nGain.connect(carrierMix);

    startNodes.push(noise);
  } else {
    // Crisp 2-tone cyborg synth chord (124 Hz + 186 Hz) + bright hiss
    const car1 = offline.createBufferSource();
    car1.buffer = harmonicBuf;
    car1.loop = true;
    car1.playbackRate.value = 124 / baseFreqOfTable;
    const g1 = offline.createGain();
    g1.gain.value = 0.62;
    car1.connect(g1);
    g1.connect(carrierMix);

    const car2 = offline.createBufferSource();
    car2.buffer = harmonicBuf;
    car2.loop = true;
    car2.playbackRate.value = 186 / baseFreqOfTable;
    const g2 = offline.createGain();
    g2.gain.value = 0.36;
    car2.connect(g2);
    g2.connect(carrierMix);

    const noise = offline.createBufferSource();
    noise.buffer = createNoiseBuffer(offline, duration);
    const nHP = offline.createBiquadFilter();
    nHP.type = "highpass";
    nHP.frequency.value = 2200;
    const nGain = offline.createGain();
    nGain.gain.value = 0.32;
    noise.connect(nHP);
    nHP.connect(nGain);
    nGain.connect(carrierMix);

    startNodes.push(car1, car2, noise);
  }

  // Equalize male vs female vocal tract sizes onto the same target formant grid
  const estTract = Math.max(0.96, Math.min(1.24, 0.88 + detectedHz / 650));
  const targetTract = mode === "anon" ? 0.84 : mode === "ghost" ? 0.98 : 1.02;
  const bandShift = targetTract / estTract;

  const bands = [
    150, 200, 260, 340, 440, 560, 710, 900, 1140,
    1440, 1820, 2280, 2850, 3520, 4300, 5150, 6000
  ];

  const rectCurve = makeRectifierCurve();
  const master = offline.createDynamicsCompressor();
  master.threshold.value = -16;
  master.ratio.value = 4;
  master.connect(offline.destination);

  bands.forEach((fc, idx) => {
    const modBP = offline.createBiquadFilter();
    modBP.type = "bandpass";
    modBP.frequency.value = fc;
    modBP.Q.value = 2.4;

    const rect = offline.createWaveShaper();
    rect.curve = rectCurve;

    const envLP = offline.createBiquadFilter();
    envLP.type = "lowpass";
    envLP.frequency.value = 65;

    const envScale = offline.createGain();
    envScale.gain.value = 4.5 + (idx / bands.length) * 3.8;

    voicePre.connect(modBP);
    modBP.connect(rect);
    rect.connect(envLP);
    envLP.connect(envScale);

    const carFc = Math.min(TARGET_SAMPLE_RATE * 0.43, Math.max(110, fc * bandShift));
    const carBP = offline.createBiquadFilter();
    carBP.type = "bandpass";
    carBP.frequency.value = carFc;
    carBP.Q.value = 2.4;

    const bandGain = offline.createGain();
    bandGain.gain.value = 0;

    carrierMix.connect(carBP);
    carBP.connect(bandGain);
    envScale.connect(bandGain.gain);
    bandGain.connect(master);
  });

  // High-frequency consonant sibilance (>4.6kHz has zero pitch/gender, huge clarity boost)
  const sibHP = offline.createBiquadFilter();
  sibHP.type = "highpass";
  sibHP.frequency.value = 4600;
  const sibGain = offline.createGain();
  sibGain.gain.value = mode === "ghost" ? 0.35 : 0.22;
  voiceSrc.connect(sibHP);
  sibHP.connect(sibGain);
  sibGain.connect(master);

  startNodes.forEach((n) => n.start(0));

  const rendered = await offline.startRendering();
  return normalizeChannel(rendered.getChannelData(0), 0.94);
}

function encodeMonoWav(samples, sampleRate) {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);

  const writeStr = (offset, str) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, samples.length * 2, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }

  return new Blob([buffer], { type: "audio/wav" });
}

export async function warpAudioBlob(rawBlob, filterId = "anon") {
  const mono = await decodeToMono22k(rawBlob);
  const detectedHz = estimateMedianPitchHz(mono, TARGET_SAMPLE_RATE);

  let finalSamples;

  if (filterId === "original") {
    finalSamples = mono;
  } else if (filterId === "anon" || filterId === "ghost" || filterId === "robot") {
    finalSamples = await renderHdVocoder(mono, filterId, detectedHz);
  } else {
    // Gremlin / Chipmunk: always jumps sharply up so deep voices never sound recognizable
    const ratio = Math.max(1.48, Math.min(2.05, 330 / detectedHz));
    const stretched = wsolaTimeStretch(mono, ratio / 1.14);
    const shifted = resampleLinear(stretched, ratio);

    const frameCount = Math.ceil(shifted.length + 0.06 * TARGET_SAMPLE_RATE);
    const OfflineCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const offline = new OfflineCtx(1, frameCount, TARGET_SAMPLE_RATE);

    const src = offline.createBufferSource();
    src.buffer = bufferFromMono(offline, shifted);

    const hp = offline.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 260;

    const bright = offline.createBiquadFilter();
    bright.type = "highshelf";
    bright.frequency.value = 2400;
    bright.gain.value = 6;

    const comp = offline.createDynamicsCompressor();
    src.connect(hp);
    hp.connect(bright);
    bright.connect(comp);
    comp.connect(offline.destination);

    src.start(0);
    const rendered = await offline.startRendering();
    finalSamples = normalizeChannel(rendered.getChannelData(0), 0.94);
  }

  const wavBlob = encodeMonoWav(finalSamples, TARGET_SAMPLE_RATE);

  return {
    blob: wavBlob,
    url: URL.createObjectURL(wavBlob),
    duration: Number((finalSamples.length / TARGET_SAMPLE_RATE).toFixed(1)),
    sizeKB: Math.round(wavBlob.size / 1024),
    detectedHz: Math.round(detectedHz)
  };
}
