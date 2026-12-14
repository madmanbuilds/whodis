export const VOICE_FILTERS = [
  { id: "anon", label: "Witness", emoji: "🕵️", desc: "Gender-locked deep" },
  { id: "robot", label: "Robot", emoji: "🤖", desc: "14-band vocoder" },
  { id: "demon", label: "Demon", emoji: "👹", desc: "Locked 82Hz monster" },
  { id: "chipmunk", label: "Chipmunk", emoji: "🐿️", desc: "Locked helium pitch" }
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

function makeDistortionCurve(amount = 3) {
  const samples = 4096;
  const curve = new Float32Array(samples);
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / samples - 1;
    curve[i] = Math.tanh(x * amount);
  }
  return curve;
}

function makeRectifierCurve() {
  const samples = 1025;
  const curve = new Float32Array(samples);
  for (let i = 0; i < samples; i++) {
    const x = (i / 512) - 1;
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

// YIN-based pitch estimator to detect speaker's median fundamental frequency (Hz)
function estimateMedianPitchHz(samples, sampleRate) {
  const frameSize = 512;
  const minLag = Math.floor(sampleRate / 340); // ~64 samples (340 Hz)
  const maxLag = Math.floor(sampleRate / 70);  // ~315 samples (70 Hz)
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
    const rms = Math.sqrt(energy / frameSize);
    if (rms < 0.025) continue;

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
        while (tau + 1 <= maxLag && cmndf[tau + 1] < cmndf[tau]) {
          tau++;
        }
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

// WSOLA time-stretcher so pitch & formants shift without slow-mo or fast-forward tells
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

  // First frame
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
    if (norm[i] > 0.05) {
      output[i] /= norm[i];
    }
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

// Shifts pitch + formants together to target ratio while keeping speaking speed natural
function shiftPitchAndFormants(samples, pitchRatio, speedAdjust = 1.0) {
  const ratio = Math.max(0.45, Math.min(2.25, pitchRatio));
  const stretchNeeded = ratio / speedAdjust;
  const stretched = wsolaTimeStretch(samples, stretchNeeded);
  return resampleLinear(stretched, ratio);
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
  return normalizeChannel(rendered.getChannelData(0), 0.9);
}

function bufferFromMono(ctx, samples) {
  const buf = ctx.createBuffer(1, samples.length, TARGET_SAMPLE_RATE);
  buf.getChannelData(0).set(samples);
  return buf;
}

// True 14-band channel vocoder: strips original pitch/gender completely
async function renderVocoder(monoSamples) {
  const duration = monoSamples.length / TARGET_SAMPLE_RATE + 0.12;
  const frameCount = Math.ceil(duration * TARGET_SAMPLE_RATE);
  const OfflineCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const offline = new OfflineCtx(1, frameCount, TARGET_SAMPLE_RATE);

  const voiceSrc = offline.createBufferSource();
  voiceSrc.buffer = bufferFromMono(offline, monoSamples);

  // Fixed-pitch synthetic carrier (identical for every player)
  const carrierMix = offline.createGain();
  carrierMix.gain.value = 1.0;

  const osc1 = offline.createOscillator();
  osc1.type = "sawtooth";
  osc1.frequency.value = 112;
  const g1 = offline.createGain();
  g1.gain.value = 0.45;
  osc1.connect(g1);
  g1.connect(carrierMix);

  const osc2 = offline.createOscillator();
  osc2.type = "sawtooth";
  osc2.frequency.value = 113.6;
  const g2 = offline.createGain();
  g2.gain.value = 0.45;
  osc2.connect(g2);
  g2.connect(carrierMix);

  const sub = offline.createOscillator();
  sub.type = "square";
  sub.frequency.value = 56;
  const gSub = offline.createGain();
  gSub.gain.value = 0.18;
  sub.connect(gSub);
  gSub.connect(carrierMix);

  // High-frequency noise keeps consonants ("s", "t", "ch") crystal clear
  const noiseSrc = offline.createBufferSource();
  noiseSrc.buffer = createNoiseBuffer(offline, duration);
  const noiseHP = offline.createBiquadFilter();
  noiseHP.type = "highpass";
  noiseHP.frequency.value = 2100;
  const noiseGain = offline.createGain();
  noiseGain.gain.value = 0.35;
  noiseSrc.connect(noiseHP);
  noiseHP.connect(noiseGain);
  noiseGain.connect(carrierMix);

  const bands = [180, 240, 320, 420, 560, 740, 980, 1300, 1720, 2280, 3000, 3900, 4900, 6200];
  const rectCurve = makeRectifierCurve();
  const master = offline.createDynamicsCompressor();
  master.connect(offline.destination);

  for (const fc of bands) {
    // Voice envelope extractor
    const modBP = offline.createBiquadFilter();
    modBP.type = "bandpass";
    modBP.frequency.value = fc;
    modBP.Q.value = 4.2;

    const rect = offline.createWaveShaper();
    rect.curve = rectCurve;

    const envLP = offline.createBiquadFilter();
    envLP.type = "lowpass";
    envLP.frequency.value = 48;

    const envScale = offline.createGain();
    envScale.gain.value = 6.5;

    voiceSrc.connect(modBP);
    modBP.connect(rect);
    rect.connect(envLP);
    envLP.connect(envScale);

    // Carrier band modulated by voice envelope
    const carBP = offline.createBiquadFilter();
    carBP.type = "bandpass";
    carBP.frequency.value = fc;
    carBP.Q.value = 4.2;

    const bandGain = offline.createGain();
    bandGain.gain.value = 0;

    carrierMix.connect(carBP);
    carBP.connect(bandGain);
    envScale.connect(bandGain.gain);
    bandGain.connect(master);
  }

  voiceSrc.start(0);
  osc1.start(0);
  osc2.start(0);
  sub.start(0);
  noiseSrc.start(0);

  const rendered = await offline.startRendering();
  return normalizeChannel(rendered.getChannelData(0));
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
  } else if (filterId === "robot") {
    finalSamples = await renderVocoder(mono);
  } else {
    // Target pitch locks EVERY speaker (male or female) to the exact same frequency
    let targetHz = 104;
    let speedAdjust = 1.0;
    if (filterId === "anon") {
      targetHz = 104;     // Classic TV witness-protection deep lock
      speedAdjust = 1.0;
    } else if (filterId === "demon") {
      targetHz = 82;      // Deep monster lock
      speedAdjust = 0.94;
    } else if (filterId === "chipmunk") {
      targetHz = 285;     // High helium lock
      speedAdjust = 1.12;
    }

    const ratio = targetHz / detectedHz;
    const shifted = shiftPitchAndFormants(mono, ratio, speedAdjust);

    const tail = filterId === "demon" ? 0.25 : 0.08;
    const frameCount = Math.ceil(shifted.length + tail * TARGET_SAMPLE_RATE);
    const OfflineCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const offline = new OfflineCtx(1, frameCount, TARGET_SAMPLE_RATE);

    const src = offline.createBufferSource();
    src.buffer = bufferFromMono(offline, shifted);

    if (filterId === "anon") {
      // Broadcast witness mask: bandpass + subtle pitch-smear comb + gentle grit
      const hp = offline.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.value = 180;

      const lp = offline.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 2600;

      const grit = offline.createWaveShaper();
      grit.curve = makeDistortionCurve(2.2);

      const combDelay = offline.createDelay(0.05);
      combDelay.delayTime.value = 0.014;
      const combGain = offline.createGain();
      combGain.gain.value = 0.35;

      const comp = offline.createDynamicsCompressor();

      src.connect(hp);
      hp.connect(lp);
      lp.connect(grit);
      grit.connect(comp);
      grit.connect(combDelay);
      combDelay.connect(combGain);
      combGain.connect(comp);
      comp.connect(offline.destination);
    } else if (filterId === "demon") {
      const bass = offline.createBiquadFilter();
      bass.type = "lowshelf";
      bass.frequency.value = 180;
      bass.gain.value = 9;

      const grit = offline.createWaveShaper();
      grit.curve = makeDistortionCurve(3.0);

      const lp = offline.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 2400;

      const delay = offline.createDelay(0.2);
      delay.delayTime.value = 0.045;
      const echoGain = offline.createGain();
      echoGain.gain.value = 0.3;

      src.connect(bass);
      bass.connect(grit);
      grit.connect(lp);
      lp.connect(offline.destination);
      lp.connect(delay);
      delay.connect(echoGain);
      echoGain.connect(offline.destination);
    } else if (filterId === "chipmunk") {
      const hp = offline.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.value = 260;

      const bright = offline.createBiquadFilter();
      bright.type = "highshelf";
      bright.frequency.value = 2500;
      bright.gain.value = 6;

      const comp = offline.createDynamicsCompressor();
      src.connect(hp);
      hp.connect(bright);
      bright.connect(comp);
      comp.connect(offline.destination);
    }

    src.start(0);
    const rendered = await offline.startRendering();
    finalSamples = normalizeChannel(rendered.getChannelData(0));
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
