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

function easeOutBack(t) {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  const x = Math.max(0, Math.min(1, t));
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
}

function easeOutCubic(t) {
  const x = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - x, 3);
}

// Draw WHODIS incognito mask emblem natively on Canvas (no SVG taint on Safari)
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

  // Visor mask shape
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

  // Soundwave cutouts
  ctx.fillStyle = "#0B0B0F";
  drawRoundRect(ctx, 20, 25, 3.5, 6, 1.75); ctx.fill();
  drawRoundRect(ctx, 26, 22, 3.5, 12, 1.75); ctx.fill();
  drawRoundRect(ctx, 34.5, 22, 3.5, 12, 1.75); ctx.fill();
  drawRoundRect(ctx, 40.5, 25, 3.5, 6, 1.75); ctx.fill();

  // Bottom accent curve
  ctx.beginPath();
  ctx.moveTo(24, 46);
  ctx.quadraticCurveTo(32, 49.5, 40, 46);
  ctx.strokeStyle = "rgba(244,244,248,0.9)";
  ctx.lineWidth = 3;
  ctx.lineCap = "round";
  ctx.stroke();

  ctx.restore();
}

function scheduleSfx(audioCtx, dest, t0, tSuspense, tReveal) {
  // 1. Subtle pop when prompt slams in
  const popOsc = audioCtx.createOscillator();
  const popGain = audioCtx.createGain();
  popOsc.type = "sine";
  popOsc.frequency.setValueAtTime(190, t0 + 0.08);
  popOsc.frequency.exponentialRampToValueAtTime(520, t0 + 0.19);
  popGain.gain.setValueAtTime(0.001, t0 + 0.08);
  popGain.gain.linearRampToValueAtTime(0.18, t0 + 0.1);
  popGain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.24);
  popOsc.connect(popGain);
  popGain.connect(dest);
  popOsc.start(t0 + 0.08);
  popOsc.stop(t0 + 0.26);

  // 2. Suspense riser before reveal
  const risOsc = audioCtx.createOscillator();
  const risGain = audioCtx.createGain();
  risOsc.type = "triangle";
  risOsc.frequency.setValueAtTime(160, tSuspense);
  risOsc.frequency.exponentialRampToValueAtTime(420, tReveal);
  risGain.gain.setValueAtTime(0.001, tSuspense);
  risGain.gain.linearRampToValueAtTime(0.12, tReveal - 0.08);
  risGain.gain.exponentialRampToValueAtTime(0.001, tReveal + 0.02);
  risOsc.connect(risGain);
  risGain.connect(dest);
  risOsc.start(tSuspense);
  risOsc.stop(tReveal + 0.04);

  // 3. Reveal bass thump + bright chord
  const bassOsc = audioCtx.createOscillator();
  const bassGain = audioCtx.createGain();
  bassOsc.type = "sine";
  bassOsc.frequency.setValueAtTime(150, tReveal);
  bassOsc.frequency.exponentialRampToValueAtTime(46, tReveal + 0.35);
  bassGain.gain.setValueAtTime(0.001, tReveal);
  bassGain.gain.linearRampToValueAtTime(0.38, tReveal + 0.02);
  bassGain.gain.exponentialRampToValueAtTime(0.001, tReveal + 0.48);
  bassOsc.connect(bassGain);
  bassGain.connect(dest);
  bassOsc.start(tReveal);
  bassOsc.stop(tReveal + 0.5);

  [523.25, 659.25, 783.99].forEach((freq, idx) => {
    const osc = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(freq, tReveal + idx * 0.03);
    g.gain.setValueAtTime(0.001, tReveal + idx * 0.03);
    g.gain.linearRampToValueAtTime(0.09, tReveal + idx * 0.03 + 0.03);
    g.gain.exponentialRampToValueAtTime(0.001, tReveal + 0.75);
    osc.connect(g);
    g.connect(dest);
    osc.start(tReveal + idx * 0.03);
    osc.stop(tReveal + 0.8);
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
  const T_INTRO = 1.8;
  const T_CLIP_END = T_INTRO + clipDur;
  const T_SUSPENSE_END = T_CLIP_END + 1.45;
  const T_TOTAL = T_SUSPENSE_END + 2.6;

  // Route audio to MediaRecorder stream + AnalyserNode (for real bouncing bars)
  const dest = audioCtx.createMediaStreamDestination();
  const analyser = audioCtx.createAnalyser();
  analyser.fftSize = 128;
  analyser.smoothingTimeConstant = 0.75;
  const freqData = new Uint8Array(analyser.frequencyBinCount);

  // Quiet keep-alive signal ensures MP4/WebM audio track never drops during intro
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
  // Also play softly through speakers so the user hears the live render
  const monitorGain = audioCtx.createGain();
  monitorGain.gain.value = 0.75;
  clipGain.connect(monitorGain);
  monitorGain.connect(audioCtx.destination);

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

  const renderFrame = (elapsed) => {
    // 1. Background (#0B0B0F + subtle grid + top crimson glow)
    ctx.fillStyle = "#0B0B0F";
    ctx.fillRect(0, 0, W, H);

    const glowStrength = elapsed >= T_SUSPENSE_END
      ? Math.max(0.22, 0.55 - (elapsed - T_SUSPENSE_END) * 0.22)
      : 0.24;
    const rad = ctx.createRadialGradient(W / 2, 260, 20, W / 2, 340, 560);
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

    // 2. Top Brand Header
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

    // 3. Prompt Card (slams in during intro, stays pinned cleanly)
    const introScale = elapsed < 0.45 ? 0.85 + 0.15 * easeOutBack(elapsed / 0.45) : 1;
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

    // 4. Center Stage (Changes by Storyboard Beat)
    const stageY = 470;
    const stageH = 580;
    drawRoundRect(ctx, 48, stageY, W - 96, stageH, 34);
    ctx.fillStyle = "#13131B";
    ctx.fill();
    ctx.strokeStyle = elapsed >= T_SUSPENSE_END ? "rgba(255, 46, 76, 0.75)" : "#27273A";
    ctx.lineWidth = elapsed >= T_SUSPENSE_END ? 3 : 2;
    ctx.stroke();

    if (elapsed < T_CLIP_END) {
      // BEAT 1 & 2: Listening / Live Waveform
      const isPlaying = elapsed >= T_INTRO;
      ctx.textAlign = "center";
      ctx.fillStyle = "#9292AC";
      ctx.font = '700 18px "Inter", system-ui, sans-serif';
      ctx.fillText(isPlaying ? "GUESS WHO IS TALKING..." : "GET READY TO GUESS", W / 2, stageY + 68);

      ctx.fillStyle = "#F4F4F8";
      ctx.font = '700 56px "Space Grotesk", system-ui, sans-serif';
      ctx.fillText(reveal.codename || "AGENT 01", W / 2, stageY + 132);

      // Live 24-bar audio equalizer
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

      // Progress bar inside stage
      const clipProg = isPlaying ? Math.min(1, (elapsed - T_INTRO) / clipDur) : 0;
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
      // BEAT 3: Suspense + Group Vote Tally
      const p = easeOutCubic((elapsed - T_CLIP_END) / 0.45);
      ctx.save();
      ctx.globalAlpha = p;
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
      // BEAT 4: Dramatic Reveal Slam
      const tIn = (elapsed - T_SUSPENSE_END) / 0.42;
      const scale = tIn < 1 ? 0.65 + 0.35 * easeOutBack(tIn) : 1;

      // Subtle screen flash on frame 1 of reveal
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

      // Speaker Avatar Circle
      ctx.beginPath();
      ctx.arc(0, -32, 46, 0, Math.PI * 2);
      ctx.fillStyle = reveal.speakerColor || "#FF2E4C";
      ctx.fill();
      ctx.fillStyle = "#FFFFFF";
      ctx.font = '700 42px "Space Grotesk", system-ui, sans-serif';
      ctx.fillText((reveal.speakerName || "?")[0].toUpperCase(), 0, -30);

      // Big Speaker Name
      ctx.fillStyle = "#FFFFFF";
      ctx.font = '700 72px "Space Grotesk", system-ui, sans-serif';
      ctx.fillText(reveal.speakerName || "Unknown", 0, 68);

      // Result Pill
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
      ctx.fillText("Try this in your group chat 👇", W / 2, stageY + 530);
    }

    // 5. Persistent Footer Watermark
    drawRoundRect(ctx, 136, H - 154, W - 272, 68, 34);
    ctx.fillStyle = "rgba(19, 19, 27, 0.94)";
    ctx.fill();
    ctx.strokeStyle = "rgba(255, 255, 255, 0.12)";
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.textAlign = "center";
    ctx.fillStyle = "#F4F4F8";
    ctx.font = '700 25px "Space Grotesk", system-ui, sans-serif';
    ctx.fillText("whodis.madmanbuilds.com", W / 2, H - 120);

    ctx.fillStyle = "#7D7D98";
    ctx.font = '500 17px "Inter", system-ui, sans-serif';
    ctx.fillText("Free browser game · Zero downloads", W / 2, H - 56);
  };

  // Draw initial frame before starting MediaRecorder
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
    clipSource.start(audioStart + T_INTRO);
    scheduleSfx(audioCtx, dest, audioStart, audioStart + T_CLIP_END, audioStart + T_SUSPENSE_END);

    recorder.start(200);
    const wallStart = performance.now();

    const tick = () => {
      const elapsed = (performance.now() - wallStart) / 1000;
      renderFrame(elapsed);

      const pct = Math.min(99, Math.round((elapsed / T_TOTAL) * 100));
      let stageMsg = "Rendering Reel...";
      if (elapsed < T_INTRO) stageMsg = "Recording prompt intro...";
      else if (elapsed < T_CLIP_END) stageMsg = "Capturing disguised voice & waveform...";
      else if (elapsed < T_SUSPENSE_END) stageMsg = "Adding vote tally suspense...";
      else stageMsg = "Dropping the reveal...";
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
