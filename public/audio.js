export const VOICE_FILTERS = [
  { id: "chipmunk", label: "Chipmunk", emoji: "🐿️", desc: "High & fast" },
  { id: "demon", label: "Demon", emoji: "👹", desc: "Deep & gritty" },
  { id: "robot", label: "Robot", emoji: "🤖", desc: "Metallic synth" },
  { id: "radio", label: "Walkie", emoji: "📻", desc: "Scrambled radio" }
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

function makeDistortionCurve(amount = 20) {
  const samples = 44100;
  const curve = new Float32Array(samples);
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / samples - 1;
    curve[i] = Math.tanh(x * amount);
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
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // Mono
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
  const ctx = getAudioContext();
  const arrayBuffer = await rawBlob.arrayBuffer();
  const decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));

  const settings = {
    original: { rate: 1.0, tail: 0.05 },
    chipmunk: { rate: 1.48, tail: 0.05 },
    demon: { rate: 0.72, tail: 0.25 },
    robot: { rate: 0.93, tail: 0.15 },
    radio: { rate: 0.86, tail: 0.12 }
  };

  const { rate, tail } = settings[filterId] || settings.chipmunk;
  const durationOut = Math.max(0.25, decoded.duration / rate + tail);
  const frameCount = Math.ceil(durationOut * TARGET_SAMPLE_RATE);

  const OfflineCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const offline = new OfflineCtx(1, frameCount, TARGET_SAMPLE_RATE);

  const source = offline.createBufferSource();
  source.buffer = decoded;
  source.playbackRate.value = rate;

  if (filterId === "original") {
    source.connect(offline.destination);
  } else if (filterId === "chipmunk") {
    const highpass = offline.createBiquadFilter();
    highpass.type = "highpass";
    highpass.frequency.value = 240;

    const bright = offline.createBiquadFilter();
    bright.type = "highshelf";
    bright.frequency.value = 2600;
    bright.gain.value = 6;

    const comp = offline.createDynamicsCompressor();
    source.connect(highpass);
    highpass.connect(bright);
    bright.connect(comp);
    comp.connect(offline.destination);
  } else if (filterId === "demon") {
    const bass = offline.createBiquadFilter();
    bass.type = "lowshelf";
    bass.frequency.value = 180;
    bass.gain.value = 9;

    const grit = offline.createWaveShaper();
    grit.curve = makeDistortionCurve(2.8);

    const tone = offline.createBiquadFilter();
    tone.type = "lowpass";
    tone.frequency.value = 2600;

    const delay = offline.createDelay(0.2);
    delay.delayTime.value = 0.042;
    const echoGain = offline.createGain();
    echoGain.gain.value = 0.28;

    source.connect(bass);
    bass.connect(grit);
    grit.connect(tone);
    tone.connect(offline.destination);
    tone.connect(delay);
    delay.connect(echoGain);
    echoGain.connect(offline.destination);
  } else if (filterId === "robot") {
    const band = offline.createBiquadFilter();
    band.type = "bandpass";
    band.frequency.value = 1100;
    band.Q.value = 0.7;

    const ringGain = offline.createGain();
    ringGain.gain.value = 0.25;

    const osc = offline.createOscillator();
    osc.type = "sawtooth";
    osc.frequency.value = 62;
    const oscDepth = offline.createGain();
    oscDepth.gain.value = 0.75;
    osc.connect(oscDepth);
    oscDepth.connect(ringGain.gain);
    osc.start(0);

    const metallicDelay = offline.createDelay(0.1);
    metallicDelay.delayTime.value = 0.011;
    const feedback = offline.createGain();
    feedback.gain.value = 0.42;

    source.connect(band);
    band.connect(ringGain);
    ringGain.connect(offline.destination);
    ringGain.connect(metallicDelay);
    metallicDelay.connect(feedback);
    feedback.connect(metallicDelay);
    metallicDelay.connect(offline.destination);
  } else if (filterId === "radio") {
    const hp = offline.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 550;

    const lp = offline.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 2300;

    const crunch = offline.createWaveShaper();
    crunch.curve = makeDistortionCurve(4.2);

    const noise = offline.createBufferSource();
    noise.buffer = createNoiseBuffer(offline, durationOut);
    const noiseGain = offline.createGain();
    noiseGain.gain.value = 0.028;

    source.connect(hp);
    hp.connect(lp);
    lp.connect(crunch);
    crunch.connect(offline.destination);

    noise.connect(noiseGain);
    noiseGain.connect(hp);
    noise.start(0);
  }

  source.start(0);
  const rendered = await offline.startRendering();
  const normalized = normalizeChannel(rendered.getChannelData(0));
  const wavBlob = encodeMonoWav(normalized, TARGET_SAMPLE_RATE);

  return {
    blob: wavBlob,
    url: URL.createObjectURL(wavBlob),
    duration: Number(rendered.duration.toFixed(1)),
    sizeKB: Math.round(wavBlob.size / 1024)
  };
}
