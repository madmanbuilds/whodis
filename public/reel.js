const W = 720;
const H = 1280;
const FPS = 30;

function pickVideoMimeType() {
  if (typeof MediaRecorder === "undefined") return "";
  const candidates = [
    "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
    "video/mp4",
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/webm"
  ];
  for (const type of candidates) {
    if (MediaRecorder.isTypeSupported(type)) return type;
  }
  return "";
}

function drawRoundRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function wrapLines(ctx, text, maxWidth) {
  const words = String(text || "").split(/\s+/);
  const lines = [];
  let current = "";
  for (const word of words) {
    const test = current ? `${current} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && current) {
      lines.push(current);
      current = word;
    } else {
      current = test;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function clamp01(t) {
  return Math.max(0, Math.min(1, t));
}

function easeOutBack(t) {
  const c1 = 1.45;
  const c3 = c1 + 1;
  const x = clamp01(t);
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
}

function easeOutCubic(t) {
  const x = clamp01(t);
  return 1 - Math.pow(1 - x, 3);
}

function easeInOutCubic(t) {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

function drawGridBackground(ctx, glowStrength = 0.24, glowY = 300) {
  ctx.fillStyle = "#0B0B0F";
  ctx.fillRect(0, 0, W, H);

  const rad = ctx.createRadialGradient(W / 2, glowY, 20, W / 2, glowY + 80, 560);
  rad.addColorStop(0, `rgba(255, 46, 76, ${glowStrength})`);
  rad.addColorStop(1, "rgba(11, 11, 15, 0)");
  ctx.fillStyle = rad;
  ctx.fillRect(0, 0, W, H);

  ctx.strokeStyle = "rgba(255, 255, 255, 0.035)";
  ctx.lineWidth = 1;
  for (let gx = 0; gx < W; gx += 48) {
    ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, H); ctx.stroke();
  }
  for (let gy = 0; gy < H; gy += 48) {
    ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(W, gy); ctx.stroke();
  }
}

function drawBrandMark(ctx, x, y, size) {
  ctx.save();
  ctx.translate(x, y);
  const s = size / 64;
  ctx.scale(s, s);

  const grad = ctx.createLinearGradient(0, 0, 64, 64);
  grad.addColorStop(0, "#FF2E4C");
  grad.addColorStop(1, "#FF6B3D");

  drawRoundRect(ctx, 3, 3, 58, 58, 18);
  ctx.fillStyle = "#171722";
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = grad;
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(13, 28);
  ctx.bezierCurveTo(13, 21.5, 18.5, 17, 25, 17);
  ctx.lineTo(39, 17);
  ctx.bezierCurveTo(45.5, 17, 51, 21.5, 51, 28);
  ctx.lineTo(51, 31);
  ctx.bezierCurveTo(51, 35, 47.5, 38, 43.5, 38);
  ctx.lineTo(37.8, 38);
  ctx.bezierCurveTo(36, 38, 34.4, 36.8, 33.6, 35.1);
  ctx.lineTo(32.8, 33.4);
  ctx.bezierCurveTo(32.4, 32.6, 31.6, 32.6, 31.2, 33.4);
  ctx.lineTo(30.4, 35.1);
  ctx.bezierCurveTo(29.6, 36.8, 28, 38, 26.2, 38);
  ctx.lineTo(20.5, 38);
  ctx.bezierCurveTo(16.5, 38, 13, 35, 13, 31);
  ctx.closePath();
  ctx.fillStyle = grad;
  ctx.fill();

  ctx.fillStyle = "#0B0B0F";
  drawRoundRect(ctx, 20, 25, 3.5, 6, 1.75); ctx.fill();
  drawRoundRect(ctx, 26, 22, 3.5, 12, 1.75); ctx.fill();
  drawRoundRect(ctx, 34.5, 22, 3.5, 12, 1.75); ctx.fill();
  drawRoundRect(ctx, 40.5, 25, 3.5, 6, 1.75); ctx.fill();

  ctx.beginPath();
  ctx.moveTo(24, 46);
  ctx.quadraticCurveTo(32, 49.5, 40, 46);
  ctx.strokeStyle = "rgba(244,244,248,0.9)";
  ctx.lineWidth = 3;
  ctx.lineCap = "round";
  ctx.stroke();

  ctx.restore();
}

function scheduleWhoosh(audioCtx, dest, startTime, duration, freqFrom, freqTo, peakGain = 0.2) {
  const len = Math.max(1, Math.floor(audioCtx.sampleRate * duration));
  const buf = audioCtx.createBuffer(1, len, audioCtx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) {
    data[i] = Math.random() * 2 - 1;
  }

  const src = audioCtx.createBufferSource();
  src.buffer = buf;

  const filter = audioCtx.createBiquadFilter();
  filter.type = "bandpass";
  filter.Q.value = 1.5;
  filter.frequency.setValueAtTime(freqFrom, startTime);
  filter.frequency.exponentialRampToValueAtTime(freqTo, startTime + duration);

  const g = audioCtx.createGain();
  g.gain.setValueAtTime(0.001, startTime);
  g.gain.linearRampToValueAtTime(peakGain, startTime + duration * 0.5);
  g.gain.exponentialRampToValueAtTime(0.001, startTime + duration);

  src.connect(filter);
  filter.connect(g);
  g.connect(dest);
  src.start(startTime);
  src.stop(startTime + duration + 0.02);
}

function scheduleSfx(audioCtx, dest, tPop, tZoomStart, tLogoEnd, tClipEnd, tSuspenseEnd, tRevealEnd) {
  // 1. Logo pop-in ping (aligned right as logo scales in after encoder warmup)
  const popOsc = audioCtx.createOscillator();
  const popGain = audioCtx.createGain();
  popOsc.type = "sine";
  popOsc.frequency.setValueAtTime(190, tPop);
  popOsc.frequency.exponentialRampToValueAtTime(560, tPop + 0.2);
  popGain.gain.setValueAtTime(0.001, tPop);
  popGain.gain.linearRampToValueAtTime(0.22, tPop + 0.04);
  popGain.gain.exponentialRampToValueAtTime(0.001, tPop + 0.32);
  popOsc.connect(popGain);
  popGain.connect(dest);
  popOsc.start(tPop);
  popOsc.stop(tPop + 0.34);

  // 2. Silky zoom-dissolve whoosh
  scheduleWhoosh(audioCtx, dest, tZoomStart, tLogoEnd - tZoomStart + 0.05, 240, 1900, 0.2);

  // 3. Soft thud as prompt settles in
  const landOsc = audioCtx.createOscillator();
  const landGain = audioCtx.createGain();
  landOsc.type = "sine";
  landOsc.frequency.setValueAtTime(135, tLogoEnd);
  landOsc.frequency.exponentialRampToValueAtTime(58, tLogoEnd + 0.16);
  landGain.gain.setValueAtTime(0.001, tLogoEnd);
  landGain.gain.linearRampToValueAtTime(0.18, tLogoEnd + 0.02);
  landGain.gain.exponentialRampToValueAtTime(0.001, tLogoEnd + 0.2);
  landOsc.connect(landGain);
  landGain.connect(dest);
  landOsc.start(tLogoEnd);
  landOsc.stop(tLogoEnd + 0.22);

  // 4. Suspense riser before reveal
  const risOsc = audioCtx.createOscillator();
  const risGain = audioCtx.createGain();
  risOsc.type = "triangle";
  risOsc.frequency.setValueAtTime(160, tClipEnd);
  risOsc.frequency.exponentialRampToValueAtTime(440, tSuspenseEnd);
  risGain.gain.setValueAtTime(0.001, tClipEnd);
  risGain.gain.linearRampToValueAtTime(0.13, tSuspenseEnd - 0.08);
  risGain.gain.exponentialRampToValueAtTime(0.001, tSuspenseEnd + 0.02);
  risOsc.connect(risGain);
  risGain.connect(dest);
  risOsc.start(tClipEnd);
  risOsc.stop(tSuspenseEnd + 0.04);

  // 5. Reveal bass thump + bright chord
  const bassOsc = audioCtx.createOscillator();
  const bassGain = audioCtx.createGain();
  bassOsc.type = "sine";
  bassOsc.frequency.setValueAtTime(155, tSuspenseEnd);
  bassOsc.frequency.exponentialRampToValueAtTime(44, tSuspenseEnd + 0.36);
  bassGain.gain.setValueAtTime(0.001, tSuspenseEnd);
  bassGain.gain.linearRampToValueAtTime(0.38, tSuspenseEnd + 0.02);
  bassGain.gain.exponentialRampToValueAtTime(0.001, tSuspenseEnd + 0.5);
  bassOsc.connect(bassGain);
  bassGain.connect(dest);
  bassOsc.start(tSuspenseEnd);
  bassOsc.stop(tSuspenseEnd + 0.52);

  [523.25, 659.25, 783.99].forEach((freq, idx) => {
    const osc = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(freq, tSuspenseEnd + idx * 0.03);
    g.gain.setValueAtTime(0.001, tSuspenseEnd + idx * 0.03);
    g.gain.linearRampToValueAtTime(0.09, tSuspenseEnd + idx * 0.03 + 0.03);
    g.gain.exponentialRampToValueAtTime(0.001, tSuspenseEnd + 0.78);
    osc.connect(g);
    g.connect(dest);
    osc.start(tSuspenseEnd + idx * 0.03);
    osc.stop(tSuspenseEnd + 0.82);
  });

  // 6. Outro sweep + closing brand chime
  scheduleWhoosh(audioCtx, dest, tRevealEnd - 0.08, 0.34, 1500, 320, 0.14);
  [392.0, 587.33].forEach((freq, idx) => {
    const osc = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    osc.type = "sine";
    const start = tRevealEnd + 0.14 + idx * 0.12;
    osc.frequency.setValueAtTime(freq, start);
    g.gain.setValueAtTime(0.001, start);
    g.gain.linearRampToValueAtTime(0.14, start + 0.03);
    g.gain.exponentialRampToValueAtTime(0.001, start + 0.85);
    osc.connect(g);
    g.connect(dest);
    osc.start(start);
    osc.stop(start + 0.9);
  });
}

export async function generateWhodisReel({
  canvas,
  audioCtx,
  reveal,
  filterInfo,
  onProgress
}) {
  if (typeof MediaRecorder === "undefined" || !canvas.captureStream) {
    throw new Error("This browser does not support video Reel recording.");
  }

  try { await document.fonts.ready; } catch {}

  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");

  onProgress?.(5, "Loading voice clip...");

  const res = await fetch(reveal.clipUrl);
  if (!res.ok) throw new Error("Voice clip expired—play a new round to export.");
  const rawBytes = await res.arrayBuffer();
  const audioBuffer = await audioCtx.decodeAudioData(rawBytes.slice(0));

  const clipDur = Math.max(1.5, Math.min(11.0, audioBuffer.duration));
  const T_WARMUP = 0.18;          // Lets mobile video encoder lock 30fps before motion starts
  const T_LOGO_POP_END = 0.62;    // Logo pops smoothly from 0 -> center
  const T_LOGO_HOLD_END = 1.02;   // Clean hold + crimson ring pulse
  const T_LOGO_END = 1.48;        // Smooth 1x -> 3x zoom-dissolve into prompt
  const T_PROMPT_END = T_LOGO_END + 1.30;
  const T_CLIP_END = T_PROMPT_END + clipDur;
  const T_SUSPENSE_END = T_CLIP_END + 1.35;
  const T_REVEAL_END = T_SUSPENSE_END + 2.40;
  const T_TOTAL = T_REVEAL_END + 4.50; // ~4s steady hold on outro so viewers can read URL

  const dest = audioCtx.createMediaStreamDestination();
  const monitorGain = audioCtx.createGain();
  monitorGain.gain.value = 0.65;
  monitorGain.connect(audioCtx.destination);

  const sfxBus = audioCtx.createGain();
  sfxBus.gain.value = 1.0;
  sfxBus.connect(dest);
  sfxBus.connect(monitorGain);

  const analyser = audioCtx.createAnalyser();
  analyser.fftSize = 128;
  analyser.smoothingTimeConstant = 0.75;
  const freqData = new Uint8Array(analyser.frequencyBinCount);

  const keepAliveOsc = audioCtx.createOscillator();
  const keepAliveGain = audioCtx.createGain();
  keepAliveGain.gain.value = 0.0001;
  keepAliveOsc.connect(keepAliveGain);
  keepAliveGain.connect(dest);

  const clipSource = audioCtx.createBufferSource();
  clipSource.buffer = audioBuffer;
  const clipGain = audioCtx.createGain();
  clipGain.gain.value = 1.05;
  clipSource.connect(clipGain);
  clipGain.connect(analyser);
  analyser.connect(dest);
  clipGain.connect(monitorGain);

  const videoStream = canvas.captureStream(FPS);
  const combinedStream = new MediaStream([
    ...videoStream.getVideoTracks(),
    ...dest.stream.getAudioTracks()
  ]);

  const mimeType = pickVideoMimeType();
  const options = { videoBitsPerSecond: 3500000 };
  if (mimeType) options.mimeType = mimeType;

  const recorder = new MediaRecorder(combinedStream, options);
  const chunks = [];
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };

  function drawMainGameUI(elapsed, contentAlpha = 1) {
    ctx.save();
    ctx.globalAlpha = contentAlpha;

    // Top Brand Header
    drawBrandMark(ctx, 56, 74, 58);
    ctx.fillStyle = "#F4F4F8";
    ctx.font = '700 34px "Space Grotesk", system-ui, sans-serif';
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText("whodis", 130, 96);

    ctx.fillStyle = "#9292AC";
    ctx.font = '600 15px "Inter", system-ui, sans-serif';
    ctx.fillText("VOICE BLUFF CHALLENGE", 130, 122);

    // Filter pill top right
    const pillText = `${filterInfo.emoji} ${filterInfo.label.toUpperCase()}`;
    ctx.font = '700 18px "Space Grotesk", system-ui, sans-serif';
    const pillW = ctx.measureText(pillText).width + 38;
    drawRoundRect(ctx, W - 56 - pillW, 82, pillW, 42, 21);
    ctx.fillStyle = "rgba(255, 46, 76, 0.16)";
    ctx.fill();
    ctx.strokeStyle = "rgba(255, 46, 76, 0.55)";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = "#FF5770";
    ctx.textAlign = "center";
    ctx.fillText(pillText, W - 56 - pillW / 2, 104);

    // Prompt Card
    const promptTime = Math.max(0, elapsed - (T_LOGO_END - 0.22));
    const introScale = promptTime < 0.42 ? 0.92 + 0.08 * easeOutCubic(promptTime / 0.42) : 1;
    ctx.save();
    ctx.translate(W / 2, 285);
    ctx.scale(introScale, introScale);

    ctx.font = '700 32px "Space Grotesk", system-ui, sans-serif';
    const promptLines = wrapLines(ctx, `"${reveal.prompt}"`, W - 180).slice(0, 4);
    const cardH = Math.max(150, 74 + promptLines.length * 42);

    drawRoundRect(ctx, -(W - 96) / 2, -cardH / 2, W - 96, cardH, 28);
    ctx.fillStyle = "#13131B";
    ctx.fill();
    ctx.strokeStyle = "rgba(255, 46, 76, 0.42)";
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = "#FF2E4C";
    ctx.font = '700 16px "Inter", system-ui, sans-serif';
    ctx.textAlign = "center";
    ctx.fillText("THE PROMPT", 0, -cardH / 2 + 32);

    ctx.fillStyle = "#F4F4F8";
    ctx.font = '700 30px "Space Grotesk", system-ui, sans-serif';
    promptLines.forEach((line, i) => {
      ctx.fillText(line, 0, -cardH / 2 + 78 + i * 40);
    });
    ctx.restore();

    // Center Stage
    const stageY = 470;
    const stageH = 580;
    drawRoundRect(ctx, 48, stageY, W - 96, stageH, 34);
    ctx.fillStyle = "#13131B";
    ctx.fill();
    ctx.strokeStyle = elapsed >= T_SUSPENSE_END ? "rgba(255, 46, 76, 0.75)" : "#27273A";
    ctx.lineWidth = elapsed >= T_SUSPENSE_END ? 3 : 2;
    ctx.stroke();

    if (elapsed < T_CLIP_END) {
      const isPlaying = elapsed >= T_PROMPT_END;
      ctx.textAlign = "center";
      ctx.fillStyle = "#9292AC";
      ctx.font = '700 18px "Inter", system-ui, sans-serif';
      ctx.fillText(isPlaying ? "GUESS WHO IS TALKING..." : "GET READY TO GUESS", W / 2, stageY + 68);

      ctx.fillStyle = "#F4F4F8";
      ctx.font = '700 56px "Space Grotesk", system-ui, sans-serif';
      ctx.fillText(reveal.codename || "AGENT 01", W / 2, stageY + 132);

      analyser.getByteFrequencyData(freqData);
      const bars = 24;
      const barW = 14;
      const gap = 8;
      const totalW = bars * barW + (bars - 1) * gap;
      const startX = (W - totalW) / 2;
      const eqMidY = stageY + 325;

      const barGrad = ctx.createLinearGradient(0, eqMidY - 120, 0, eqMidY + 120);
      barGrad.addColorStop(0, "#FF6B3D");
      barGrad.addColorStop(1, "#FF2E4C");
      ctx.fillStyle = barGrad;

      for (let i = 0; i < bars; i++) {
        let energy = 0.08;
        if (isPlaying) {
          const bin = Math.min(freqData.length - 1, Math.floor((i / bars) * 26) + 1);
          const raw = freqData[bin] / 255;
          const wave = 0.14 + 0.12 * Math.sin(elapsed * 9 + i * 0.6);
          energy = Math.max(wave, raw);
        } else {
          energy = 0.1 + 0.06 * Math.sin(elapsed * 5 + i * 0.45);
        }
        const bh = Math.max(18, energy * 220);
        drawRoundRect(ctx, startX + i * (barW + gap), eqMidY - bh / 2, barW, bh, 7);
        ctx.fill();
      }

      const clipProg = isPlaying ? Math.min(1, (elapsed - T_PROMPT_END) / clipDur) : 0;
      drawRoundRect(ctx, 110, stageY + 495, W - 220, 14, 7);
      ctx.fillStyle = "#222232";
      ctx.fill();
      if (clipProg > 0) {
        drawRoundRect(ctx, 110, stageY + 495, Math.max(14, (W - 220) * clipProg), 14, 7);
        ctx.fillStyle = "#FF2E4C";
        ctx.fill();
      }

      ctx.fillStyle = "#9292AC";
      ctx.font = '600 20px "Inter", system-ui, sans-serif';
      ctx.fillText(
        isPlaying ? "Comment your guess before the reveal 👇" : "Sound on 🔊",
        W / 2,
        stageY + 542
      );
    } else if (elapsed < T_SUSPENSE_END) {
      const p = easeOutCubic((elapsed - T_CLIP_END) / 0.42);
      ctx.save();
      ctx.globalAlpha = contentAlpha * p;
      ctx.textAlign = "center";

      ctx.fillStyle = "#FF6B3D";
      ctx.font = '700 22px "Space Grotesk", system-ui, sans-serif';
      ctx.fillText("THE GROUP GUESSED...", W / 2, stageY + 130);

      if (reveal.topGuess) {
        ctx.fillStyle = "#F4F4F8";
        ctx.font = '700 66px "Space Grotesk", system-ui, sans-serif';
        ctx.fillText(reveal.topGuess.suspectName, W / 2, stageY + 250);

        const barW = W - 220;
        drawRoundRect(ctx, 110, stageY + 320, barW, 28, 14);
        ctx.fillStyle = "#222232";
        ctx.fill();
        const fillW = Math.max(28, barW * (reveal.topGuess.pct / 100) * p);
        drawRoundRect(ctx, 110, stageY + 320, fillW, 28, 14);
        ctx.fillStyle = "#FF2E4C";
        ctx.fill();

        ctx.fillStyle = "#F4F4F8";
        ctx.font = '700 28px "Space Grotesk", system-ui, sans-serif';
        ctx.fillText(`${reveal.topGuess.pct}% of votes`, W / 2, stageY + 392);
      } else {
        ctx.fillStyle = "#F4F4F8";
        ctx.font = '700 54px "Space Grotesk", system-ui, sans-serif';
        ctx.fillText("DRUMROLL...", W / 2, stageY + 280);
      }

      ctx.fillStyle = "#9292AC";
      ctx.font = '600 22px "Inter", system-ui, sans-serif';
      ctx.fillText("Were they right? 👀", W / 2, stageY + 490);
      ctx.restore();
    } else {
      const tIn = (elapsed - T_SUSPENSE_END) / 0.42;
      const scale = tIn < 1 ? 0.72 + 0.28 * easeOutBack(tIn) : 1;

      if (elapsed - T_SUSPENSE_END < 0.25) {
        const flashAlpha = (1 - (elapsed - T_SUSPENSE_END) / 0.25) * 0.3;
        drawRoundRect(ctx, 48, stageY, W - 96, stageH, 34);
        ctx.fillStyle = `rgba(255, 46, 76, ${flashAlpha})`;
        ctx.fill();
      }

      ctx.save();
      ctx.translate(W / 2, stageY + 260);
      ctx.scale(scale, scale);
      ctx.textAlign = "center";

      ctx.fillStyle = "#9292AC";
      ctx.font = '700 22px "Inter", system-ui, sans-serif';
      ctx.fillText("IT WAS ACTUALLY", 0, -110);

      ctx.beginPath();
      ctx.arc(0, -32, 46, 0, Math.PI * 2);
      ctx.fillStyle = reveal.speakerColor || "#FF2E4C";
      ctx.fill();
      ctx.fillStyle = "#FFFFFF";
      ctx.font = '700 42px "Space Grotesk", system-ui, sans-serif';
      ctx.fillText((reveal.speakerName || "?")[0].toUpperCase(), 0, -30);

      ctx.fillStyle = "#FFFFFF";
      ctx.font = '700 72px "Space Grotesk", system-ui, sans-serif';
      ctx.fillText(reveal.speakerName || "Unknown", 0, 68);

      const verdict = reveal.fooledCount > 0
        ? `FOOLED ${reveal.fooledCount} FRIEND${reveal.fooledCount > 1 ? "S" : ""} 🎭`
        : "BUSTED BY THE GROUP 🚨";
      ctx.font = '700 22px "Space Grotesk", system-ui, sans-serif';
      const vW = ctx.measureText(verdict).width + 52;
      drawRoundRect(ctx, -vW / 2, 126, vW, 50, 25);
      ctx.fillStyle = reveal.fooledCount > 0 ? "rgba(0, 208, 132, 0.18)" : "rgba(255, 46, 76, 0.2)";
      ctx.fill();
      ctx.strokeStyle = reveal.fooledCount > 0 ? "#00D084" : "#FF2E4C";
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = reveal.fooledCount > 0 ? "#00D084" : "#FF5770";
      ctx.fillText(verdict, 0, 152);
      ctx.restore();

      ctx.textAlign = "center";
      ctx.fillStyle = "#9292AC";
      ctx.font = '600 21px "Inter", system-ui, sans-serif';
      ctx.fillText("Did you guess right? 👇", W / 2, stageY + 530);
    }

    // Subtle Persistent Footer Watermark
    drawRoundRect(ctx, 156, H - 144, W - 312, 56, 28);
    ctx.fillStyle = "rgba(19, 19, 27, 0.9)";
    ctx.fill();
    ctx.strokeStyle = "rgba(255, 255, 255, 0.1)";
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.textAlign = "center";
    ctx.fillStyle = "#D4D4E4";
    ctx.font = '700 22px "Space Grotesk", system-ui, sans-serif';
    ctx.fillText("whodis.madmanbuilds.com", W / 2, H - 116);

    ctx.restore();
  }

  function drawLogoSplashIntro(elapsed) {
    // Always draw opaque grid background first (prevents ghosting/trails)
    const zoomP = elapsed >= T_LOGO_HOLD_END
      ? easeInOutCubic((elapsed - T_LOGO_HOLD_END) / (T_LOGO_END - T_LOGO_HOLD_END))
      : 0;
    const glowY = (H / 2 - 40) * (1 - zoomP) + 280 * zoomP;
    const glowStrength = elapsed < T_WARMUP
      ? 0.08
      : 0.16 + 0.2 * easeOutCubic(clamp01((elapsed - T_WARMUP) / 0.45)) * (1 - 0.35 * zoomP);

    drawGridBackground(ctx, glowStrength, glowY);

    // Smoothly fade the game UI in behind the dissolving logo during the zoom phase
    if (zoomP > 0.01) {
      drawMainGameUI(elapsed, zoomP);
    }

    if (elapsed < T_WARMUP) return;

    let logoScale = 1;
    let logoAlpha = 1;
    let textAlpha = 0;

    if (elapsed < T_LOGO_POP_END) {
      const p = clamp01((elapsed - T_WARMUP) / (T_LOGO_POP_END - T_WARMUP));
      logoScale = Math.max(0.02, easeOutBack(p));
      logoAlpha = clamp01(p * 2.5);
      textAlpha = clamp01((p - 0.3) / 0.65);
    } else if (elapsed < T_LOGO_HOLD_END) {
      const p = clamp01((elapsed - T_LOGO_POP_END) / (T_LOGO_HOLD_END - T_LOGO_POP_END));
      logoScale = 1 + 0.03 * Math.sin(p * Math.PI);
      logoAlpha = 1;
      textAlpha = 1;

      // Crisp shockwave ring synced to pop peak
      ctx.save();
      ctx.beginPath();
      ctx.arc(W / 2, H / 2 - 36, 112 + easeOutCubic(p) * 190, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(255, 46, 76, ${(1 - p) * 0.55})`;
      ctx.lineWidth = Math.max(2, 8 * (1 - p));
      ctx.stroke();
      ctx.restore();
    } else {
      // Smooth controlled zoom (1x -> 3.0x) with clean fade-out (no lag spikes)
      logoScale = 1 + zoomP * 2.0;
      logoAlpha = clamp01(1 - zoomP * 1.15);
      textAlpha = clamp01(1 - zoomP * 2.2);
    }

    if (logoAlpha > 0.01) {
      ctx.save();
      ctx.globalAlpha = logoAlpha;
      ctx.translate(W / 2, H / 2 - 36);
      ctx.scale(logoScale, logoScale);
      drawBrandMark(ctx, -110, -110, 220);
      ctx.restore();
    }

    if (textAlpha > 0.01) {
      ctx.save();
      ctx.globalAlpha = textAlpha;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = "#F4F4F8";
      ctx.font = '700 66px "Space Grotesk", system-ui, sans-serif';
      ctx.fillText("whodis", W / 2, H / 2 + 138);

      ctx.fillStyle = "#FF5770";
      ctx.font = '700 19px "Inter", system-ui, sans-serif';
      ctx.fillText("WHO ACTUALLY SAID IT?", W / 2, H / 2 + 188);
      ctx.restore();
    }
  }

  function drawOutroCard(elapsed) {
    const ot = elapsed - T_REVEAL_END;
    const crossP = easeInOutCubic(clamp01(ot / 0.45));

    // Solid background every frame + clean crossfade from Reveal -> Outro
    drawGridBackground(ctx, 0.24 + 0.1 * crossP, 280 * (1 - crossP) + (H / 2 - 120) * crossP);
    if (crossP < 0.99) {
      drawMainGameUI(T_REVEAL_END - 0.01, 1 - crossP);
    }

    ctx.save();
    ctx.globalAlpha = crossP;

    // Gentle ambient pulse ring behind outro logo
    const ringPulse = 1 + 0.05 * Math.sin(ot * 3.4);
    ctx.beginPath();
    ctx.arc(W / 2, 415, 118 * ringPulse, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(255, 46, 76, 0.15)";
    ctx.fill();

    // Popping WHODIS Logo Mark
    const logoP = clamp01((ot - 0.06) / 0.44);
    const logoScale = logoP > 0 ? 0.6 + 0.4 * easeOutBack(logoP) : 0.01;
    ctx.save();
    ctx.translate(W / 2, 415);
    ctx.scale(logoScale, logoScale);
    drawBrandMark(ctx, -96, -96, 192);
    ctx.restore();

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#FFFFFF";
    ctx.font = '700 76px "Space Grotesk", system-ui, sans-serif';
    ctx.fillText("whodis", W / 2, 578);

    // Headline + CTA Pill
    const ctaP = easeOutCubic(clamp01((ot - 0.18) / 0.45));
    ctx.save();
    ctx.globalAlpha = crossP * ctaP;
    const slideY = (1 - ctaP) * 24;

    ctx.fillStyle = "#9292AC";
    ctx.font = '700 24px "Inter", system-ui, sans-serif';
    ctx.fillText("PLAY WITH YOUR GROUP CHAT", W / 2, 650 + slideY);

    const pillW = W - 116;
    const pillH = 92;
    const pillX = 58;
    const pillY = 716 + slideY;

    const pillGrad = ctx.createLinearGradient(pillX, pillY, pillX + pillW, pillY + pillH);
    pillGrad.addColorStop(0, "#FF2E4C");
    pillGrad.addColorStop(1, "#FF6B3D");

    drawRoundRect(ctx, pillX, pillY, pillW, pillH, 46);
    ctx.fillStyle = pillGrad;
    ctx.fill();

    // Two clean shine sweeps across the URL pill during the 4.5s hold
    [0.75, 2.55].forEach((sweepStart) => {
      const sweepP = clamp01((ot - sweepStart) / 0.85);
      if (sweepP > 0 && sweepP < 1) {
        ctx.save();
        drawRoundRect(ctx, pillX, pillY, pillW, pillH, 46);
        ctx.clip();
        const sx = pillX - 120 + sweepP * (pillW + 240);
        const shine = ctx.createLinearGradient(sx - 60, pillY, sx + 60, pillY + pillH);
        shine.addColorStop(0, "rgba(255,255,255,0)");
        shine.addColorStop(0.5, "rgba(255,255,255,0.38)");
        shine.addColorStop(1, "rgba(255,255,255,0)");
        ctx.fillStyle = shine;
        ctx.fillRect(pillX, pillY, pillW, pillH);
        ctx.restore();
      }
    });

    ctx.fillStyle = "#FFFFFF";
    ctx.font = '700 34px "Space Grotesk", system-ui, sans-serif';
    ctx.fillText("whodis.madmanbuilds.com", W / 2, pillY + pillH / 2);

    ctx.fillStyle = "#F4F4F8";
    ctx.font = '600 22px "Inter", system-ui, sans-serif';
    ctx.fillText("FREE  ·  NO DOWNLOAD  ·  NO SIGNUP", W / 2, 868 + slideY);

    ctx.fillStyle = "#6F6F8A";
    ctx.font = '600 19px "Space Grotesk", system-ui, sans-serif';
    ctx.fillText("built by @madmanbuilds", W / 2, H - 102);

    ctx.restore();
    ctx.restore();
  }

  const renderFrame = (elapsed) => {
    ctx.globalAlpha = 1;
    if (elapsed < T_LOGO_END) {
      drawLogoSplashIntro(elapsed);
    } else if (elapsed < T_REVEAL_END) {
      const glowStrength = elapsed >= T_SUSPENSE_END
        ? Math.max(0.22, 0.55 - (elapsed - T_SUSPENSE_END) * 0.22)
        : 0.24;
      drawGridBackground(ctx, glowStrength, 280);
      drawMainGameUI(elapsed, 1);
    } else {
      drawOutroCard(elapsed);
    }
  };

  renderFrame(0);

  return new Promise((resolve, reject) => {
    recorder.onerror = (e) => reject(e.error || new Error("Video recorder failed."));

    recorder.onstop = () => {
      try { keepAliveOsc.stop(); } catch {}
      videoStream.getTracks().forEach((t) => t.stop());
      const finalType = recorder.mimeType || mimeType || "video/webm";
      const ext = finalType.includes("mp4") ? "mp4" : "webm";
      const blob = new Blob(chunks, { type: finalType });
      const safeName = (reveal.speakerName || "reveal").replace(/[^a-z0-9]/gi, "").toLowerCase() || "clip";
      resolve({
        blob,
        url: URL.createObjectURL(blob),
        mimeType: finalType,
        ext,
        fileName: `whodis-${safeName}.${ext}`
      });
    };

    const audioStart = audioCtx.currentTime + 0.08;
    keepAliveOsc.start(audioStart);
    clipSource.start(audioStart + T_PROMPT_END);
    scheduleSfx(
      audioCtx,
      sfxBus,
      audioStart + T_WARMUP,
      audioStart + T_LOGO_HOLD_END,
      audioStart + T_LOGO_END,
      audioStart + T_CLIP_END,
      audioStart + T_SUSPENSE_END,
      audioStart + T_REVEAL_END
    );

    recorder.start(200);
    const wallStart = performance.now();

    const tick = () => {
      const elapsed = (performance.now() - wallStart) / 1000;
      renderFrame(elapsed);

      const pct = Math.min(99, Math.round((elapsed / T_TOTAL) * 100));
      let stageMsg = "Rendering Reel...";
      if (elapsed < T_LOGO_END) stageMsg = "Animating WHODIS logo intro...";
      else if (elapsed < T_PROMPT_END) stageMsg = "Dropping the prompt...";
      else if (elapsed < T_CLIP_END) stageMsg = "Capturing disguised voice & waveform...";
      else if (elapsed < T_SUSPENSE_END) stageMsg = "Building vote tally suspense...";
      else if (elapsed < T_REVEAL_END) stageMsg = "Dropping the reveal...";
      else stageMsg = "Holding branded outro...";
      onProgress?.(pct, stageMsg);

      if (elapsed < T_TOTAL) {
        requestAnimationFrame(tick);
      } else {
        onProgress?.(100, "Finalizing video...");
        if (recorder.state === "recording") recorder.stop();
      }
    };

    requestAnimationFrame(tick);
  });
}
