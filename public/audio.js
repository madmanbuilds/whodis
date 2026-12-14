export const VOICE_FILTERS = [
  { id: "chipmunk", label: "Chipmunk", emoji: "🐿️", desc: "High cartoon helium" },
  { id: "giant", label: "Giant", emoji: "👹", desc: "Deep booming villain" },
  { id: "alien", label: "Alien", emoji: "👽", desc: "Wobbly sci-fi pitch" },
  { id: "anon", label: "Anon Boss", emoji: "🕵️", desc: "Deep crisp intercom" }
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

function normalizeChannel(samples, targetPeak = 0.94) {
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

// Detects speaker's natural pitch so male & female voices land in the same disguised zone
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

// Clean time-stretcher (same engine behind Chipmunk) so pitch shifts without slow-mo/fast-forward
function wsolaTimeStretch(input, stretchFactor) {
  if (Math.abs(stretchFactor - 1) < 0.03) return input;
  const N = 1024;
  const Hs = 512;
  const searchRadius = 144;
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

function shiftVoiceClean(samples, pitchRatio, speedAdjust = 1.0) {
  const stretched = wsolaTimeStretch(samples, pitchRatio / speedAdjust);
  return resampleLinear(stretched, pitchRatio);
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

export async function warpAudioBlob(rawBlob, filterId = "chipmunk") {
  const mono = await decodeToMono22k(rawBlob);
  const detectedHz = estimateMedianPitchHz(mono, TARGET_SAMPLE_RATE);

  let finalSamples;

  if (filterId === "original") {
    finalSamples = mono;
  } else {
    // Every filter forces a big pitch + formant jump outside normal human range
    let ratio = 1.65;
    let speedAdjust = 1.0;
    let tail = 0.08;

    if (filterId === "chipmunk") {
      ratio = Math.max(1.58, Math.min(2.2, 355 / detectedHz));
      speedAdjust = 1.1;
      tail = 0.06;
    } else if (filterId === "giant") {
      ratio = Math.max(0.46, Math.min(0.6, 68 / detectedHz));
      speedAdjust = 0.94;
      tail = 0.22;
    } else if (filterId === "alien") {
      ratio = Math.max(1.42, Math.min(1.88, 290 / detectedHz));
      speedAdjust = 1.04;
      tail = 0.14;
    } else if (filterId === "anon") {
      ratio = Math.max(0.5, Math.min(0.68, 82 / detectedHz));
      speedAdjust = 1.0;
      tail = 0.08;
    }

    const shifted = shiftVoiceClean(mono, ratio, speedAdjust);
    const frameCount = Math.ceil(shifted.length + tail * TARGET_SAMPLE_RATE);
    const OfflineCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const offline = new OfflineCtx(1, frameCount, TARGET_SAMPLE_RATE);

    const src = offline.createBufferSource();
    src.buffer = bufferFromMono(offline, shifted);

    const comp = offline.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.ratio.value = 4;
    comp.connect(offline.destination);

    if (filterId === "chipmunk") {
      const hp = offline.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.value = 240;

      const bright = offline.createBiquadFilter();
      bright.type = "highshelf";
      bright.frequency.value = 2400;
      bright.gain.value = 5;

      src.connect(hp);
      hp.connect(bright);
      bright.connect(comp);
    } else if (filterId === "giant") {
      const hp = offline.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.value = 65;

      const bass = offline.createBiquadFilter();
      bass.type = "lowshelf";
      bass.frequency.value = 150;
      bass.gain.value = 5;

      // Presence boost keeps deep words crisp instead of muffled
      const clarity = offline.createBiquadFilter();
      clarity.type = "peaking";
      clarity.frequency.value = 1700;
      clarity.Q.value = 1.0;
      clarity.gain.value = 6.5;

      const echo = offline.createDelay(0.2);
      echo.delayTime.value = 0.055;
      const echoGain = offline.createGain();
      echoGain.gain.value = 0.22;

      src.connect(hp);
      hp.connect(bass);
      bass.connect(clarity);
      clarity.connect(comp);
      clarity.connect(echo);
      echo.connect(echoGain);
      echoGain.connect(comp);
    } else if (filterId === "alien") {
      const hp = offline.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.value = 200;

      // Clean pitch-wobble vibrato via modulated delay (zero static)
      const wobbleDelay = offline.createDelay(0.08);
      wobbleDelay.delayTime.value = 0.015;

      const lfo = offline.createOscillator();
      lfo.type = "sine";
      lfo.frequency.value = 7.5;
      const lfoDepth = offline.createGain();
      lfoDepth.gain.value = 0.0026;
      lfo.connect(lfoDepth);
      lfoDepth.connect(wobbleDelay.delayTime);
      lfo.start(0);

      const bright = offline.createBiquadFilter();
      bright.type = "peaking";
      bright.frequency.value = 2100;
      bright.gain.value = 4;

      src.connect(hp);
      hp.connect(wobbleDelay);
      wobbleDelay.connect(bright);
      bright.connect(comp);
    } else if (filterId === "anon") {
      // Crisp intercom EQ with zero noise/static
      const hp = offline.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.value = 240;

      const clarity = offline.createBiquadFilter();
      clarity.type = "peaking";
      clarity.frequency.value = 1450;
      clarity.Q.value = 1.1;
      clarity.gain.value = 6;

      const lp = offline.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 3400;

      src.connect(hp);
      hp.connect(clarity);
      clarity.connect(lp);
      lp.connect(comp);
    }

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
