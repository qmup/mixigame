/**
 * live_capture.js - Continuous Live Screen Capture + ROI Cropper + Always-On-Top Floating PiP HUD
 * Uses standard browser getDisplayMedia() + Frame Stability Detection + Document PiP / Video PiP fallback.
 * Works across all 5 games in PuzzleHub with zero extension installation required.
 */

(function () {
  'use strict';

  const els = {
    toggleBtn: document.getElementById('liveToggleBtn'),
    redetectBtn: document.getElementById('liveRedetectBtn'),
    pauseBtn: document.getElementById('livePauseBtn'),
    cropBtn: document.getElementById('liveCropBtn'),
    autoGameCheck: document.getElementById('liveAutoGameCheck'),
    intervalSelect: document.getElementById('liveIntervalSelect'),
    statusPill: document.getElementById('liveStatusPill'),
    cropPanel: document.getElementById('liveCropPanel'),
    cropCanvas: document.getElementById('liveCropCanvas'),
    cropResetBtn: document.getElementById('liveCropResetBtn'),
    cropDoneBtn: document.getElementById('liveCropDoneBtn')
  };

  const state = {
    stream: null,
    video: null,
    timer: null,
    paused: false,
    busy: false,
    stopping: false,
    pendingPipRetry: false,
    intervalMs: 450,
    autoGameDetect: !els.autoGameCheck || els.autoGameCheck.checked,
    prevSig: null,
    lastSolvedSig: null,
    stableHits: 0,
    autoPausedOnce: false,
    roi: null,          // manual override { x, y, w, h } normalized 0..1
    autoRoiHint: null,  // cached auto-detected { x, y, w, h, srcW, srcH, gameId }
    cropOpen: false,
    cropDragging: false,
    cropStart: null,
    cropCur: null,
    cropPreviewTimer: null,
    // Floating PiP HUD state
    docPipWin: null,
    docPipRefs: null,
    videoPipCanvas: null,
    videoPipEl: null
  };

  // Offscreen canvases for frame extraction, auto-crop output & 48x48 perceptual stability signature
  const frameCanvas = document.createElement('canvas');
  const frameCtx = frameCanvas.getContext('2d', { willReadFrequently: true });
  const cropOutCanvas = document.createElement('canvas');
  const cropOutCtx = cropOutCanvas.getContext('2d', { willReadFrequently: true });
  const sigCanvas = document.createElement('canvas');
  sigCanvas.width = 48;
  sigCanvas.height = 48;
  const sigCtx = sigCanvas.getContext('2d', { willReadFrequently: true });

  function getActiveGameObj() {
    if (!window.PuzzleHub || !window.PuzzleHub.games) return null;
    return window.PuzzleHub.games[window.PuzzleHub.activeGame] || null;
  }

  function cropCanvasToRect(srcCanvas, rect) {
    if (!rect) return srcCanvas;
    const x = Math.max(0, Math.min(srcCanvas.width - 2, Math.round(rect.x)));
    const y = Math.max(0, Math.min(srcCanvas.height - 2, Math.round(rect.y)));
    const w = Math.max(2, Math.min(srcCanvas.width - x, Math.round(rect.w)));
    const h = Math.max(2, Math.min(srcCanvas.height - y, Math.round(rect.h)));
    if (x === 0 && y === 0 && w === srcCanvas.width && h === srcCanvas.height) {
      return srcCanvas;
    }
    cropOutCanvas.width = w;
    cropOutCanvas.height = h;
    cropOutCtx.drawImage(srcCanvas, x, y, w, h, 0, 0, w, h);
    return cropOutCanvas;
  }

  function setStatus(text, mode = 'idle') {
    if (!els.statusPill) return;
    els.statusPill.textContent = text;
    els.statusPill.className = `live-status-pill live-${mode}`;
    refreshHud();
  }

  // --- Perceptual Frame Signature (48x48 grayscale L1 diff) ---

  function computeSignature(srcCanvas) {
    sigCtx.drawImage(srcCanvas, 0, 0, 48, 48);
    const d = sigCtx.getImageData(0, 0, 48, 48).data;
    const out = new Uint8Array(48 * 48);
    for (let i = 0, j = 0; i < out.length; i++, j += 4) {
      out[i] = (d[j] * 77 + d[j + 1] * 150 + d[j + 2] * 29) >> 8;
    }
    return out;
  }

  function sigMetrics(a, b) {
    if (!a || !b || a.length !== b.length) return { meanDiff: 255, changedRatio: 1 };
    let sum = 0;
    let changed = 0;
    for (let i = 0; i < a.length; i++) {
      const d = Math.abs(a[i] - b[i]);
      sum += d;
      if (d > 14) changed++;
    }
    return {
      meanDiff: sum / a.length,
      changedRatio: changed / a.length
    };
  }

  function sigDiff(a, b) {
    return sigMetrics(a, b).meanDiff;
  }

  // --- Capture Current Frame (with optional ROI crop) ---

  function grabCurrentFrame() {
    if (!state.video || state.video.readyState < 2 || !state.video.videoWidth) return null;
    const vw = state.video.videoWidth;
    const vh = state.video.videoHeight;

    const rx = state.roi ? Math.round(state.roi.x * vw) : 0;
    const ry = state.roi ? Math.round(state.roi.y * vh) : 0;
    const rw = state.roi ? Math.max(40, Math.round(state.roi.w * vw)) : vw;
    const rh = state.roi ? Math.max(40, Math.round(state.roi.h * vh)) : vh;

    const maxDim = 1440;
    const scale = Math.min(1, maxDim / Math.max(rw, rh));
    const dw = Math.max(1, Math.round(rw * scale));
    const dh = Math.max(1, Math.round(rh * scale));

    frameCanvas.width = dw;
    frameCanvas.height = dh;
    frameCtx.drawImage(state.video, rx, ry, rw, rh, 0, 0, dw, dh);
    return frameCanvas;
  }

  // --- Unified Start / Stop Screen Capture + Always-On-Top Floating PiP ---

  async function startCapture() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
      setStatus('Trình duyệt không hỗ trợ Live Capture (hãy dùng Chrome/Edge trên HTTPS).', 'error');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          cursor: 'never',
          frameRate: { ideal: 8, max: 15 }
        },
        audio: false
      });

      state.stream = stream;
      state.paused = false;
      state.prevSig = null;
      state.lastSolvedSig = null;
      state.stableHits = 0;
      state.autoPausedOnce = false;
      state.autoRoiHint = null;
      state.pendingPipRetry = false;

      // Immediately open PiP right after getDisplayMedia resolves (before awaiting video.play)
      // to preserve Chrome transient user activation so Live + PiP open together in 1 click!
      const pipOpened = await openFloatingHud(true);

      const video = document.createElement('video');
      video.srcObject = stream;
      video.muted = true;
      video.playsInline = true;
      await video.play();
      if (!state.stream) {
        // User already closed PiP while video was starting
        video.srcObject = null;
        return;
      }
      state.video = video;

      const track = stream.getVideoTracks()[0];
      if (track) {
        track.addEventListener('ended', () => stopCapture());
      }

      updateToolbarUI();
      if (!pipOpened) {
        armPendingPipRetry();
        setStatus('🔴 Live đã bật · Bấm bất kỳ đâu trên trang (hoặc thanh này) để mở cửa sổ PiP nổi', 'warning');
      } else {
        setStatus('🔴 Đang bật Live + PiP · Chờ phát hiện màn chơi...', 'active');
      }
      restartPollTimer();
      // Immediate first check after 280ms
      setTimeout(() => tick(true, false), 280);
    } catch (err) {
      if (err && err.name === 'NotAllowedError') {
        setStatus('Đã hủy chọn cửa sổ chia sẻ màn hình.', 'idle');
      } else {
        setStatus(`Không thể bật Live + PiP: ${err ? err.message : 'Lỗi không rõ'}`, 'error');
      }
    }
  }

  function armPendingPipRetry() {
    state.pendingPipRetry = true;
    const retry = async () => {
      if (!state.pendingPipRetry || !state.stream) return;
      state.pendingPipRetry = false;
      const ok = await openFloatingHud(false);
      if (ok && state.stream) {
        setStatus('🔴 Đang bật Live + PiP · Đang theo dõi màn chơi...', 'active');
      }
    };
    window.addEventListener('pointerdown', retry, { once: true, capture: true });
    window.addEventListener('keydown', retry, { once: true, capture: true });
  }

  function closeFloatingHudOnly() {
    if (state.docPipWin && !state.docPipWin.closed) {
      try { state.docPipWin.close(); } catch (_) {}
    }
    state.docPipWin = null;
    state.docPipRefs = null;
    if (document.pictureInPictureElement) {
      try { document.exitPictureInPicture(); } catch (_) {}
    }
  }

  function stopCapture() {
    if (state.stopping) return;
    state.stopping = true;
    try {
      state.pendingPipRetry = false;
      if (state.timer) {
        clearInterval(state.timer);
        state.timer = null;
      }
      stopCropPreview();
      if (state.stream) {
        state.stream.getTracks().forEach((t) => t.stop());
        state.stream = null;
      }
      if (state.video) {
        state.video.srcObject = null;
        state.video = null;
      }
      closeFloatingHudOnly();
      state.prevSig = null;
      state.lastSolvedSig = null;
      state.paused = false;
      state.autoPausedOnce = false;
      state.autoRoiHint = null;
      updateToolbarUI();
      setStatus('Live + PiP đang tắt · Bấm "Bật Live + PiP" để chọn tab game và tự mở cửa sổ gợi ý nổi', 'idle');
    } finally {
      state.stopping = false;
    }
  }

  function redetectGame() {
    if (!state.stream) return;
    state.autoRoiHint = null;
    state.lastSolvedSig = null;
    state.autoPausedOnce = false;
    state.paused = false;
    state.stableHits = 0;
    const g = getActiveGameObj();
    if (g && typeof g.onLiveReset === 'function') g.onLiveReset();
    updateToolbarUI();
    if (state.docPipRefs) {
      state.docPipRefs.headline.textContent = '🔍 Đang nhận diện lại game...';
      state.docPipRefs.subline.textContent = 'Đang quét toàn bộ khung hình cho cả 6 trò chơi';
    }
    setStatus('🔍 Đang nhận diện lại game trong tab...', 'active');
    tick(true, true);
  }

  function restartPollTimer() {
    if (state.timer) clearInterval(state.timer);
    if (!state.stream) return;
    const game = getActiveGameObj();
    const ms = (game && game.fastLive)
      ? Math.min(state.intervalMs, game.fastIntervalMs || 160)
      : state.intervalMs;
    state.timer = setInterval(() => tick(false), ms);
  }

  async function tick(forceSnap = false, forceRedetect = false) {
    if (!state.stream || state.busy) return;
    if (!forceSnap && state.paused) return;

    const canvas = grabCurrentFrame();
    if (!canvas) return;

    const sig = computeSignature(canvas);
    const curGameId = window.PuzzleHub ? window.PuzzleHub.activeGame : 'game1';
    const curGame = getActiveGameObj();

    // If a one-shot game (e.g. Jigsaw Shift) already solved this board, stay quiet while dragging pieces,
    // but automatically wake up when the user switches to a new level or another game (meanDiff > 12)!
    if (!forceSnap && state.autoPausedOnce) {
      const jump = sigMetrics(sig, state.lastSolvedSig);
      state.prevSig = sig;
      if (jump.meanDiff <= 12.0) return;
      state.autoPausedOnce = false;
      state.autoRoiHint = null;
      state.stableHits = 0;
      return;
    }

    const isFast = Boolean(curGame && curGame.fastLive);

    if (!forceSnap) {
      const motion = sigMetrics(sig, state.prevSig);
      state.prevSig = sig;

      if (isFast) {
        // Fast live mode (e.g. Lật Thẻ): capture immediately during quick flips (per-cell transition filter handles animation)
        if (state.lastSolvedSig) {
          const diff = sigMetrics(sig, state.lastSolvedSig);
          if (diff.meanDiff <= 0.30 && diff.changedRatio <= 0.004) {
            return;
          }
        }
      } else {
        // Wait until animation settles
        const motionThr = (curGame && curGame.liveSensitive) ? 2.4 : 2.1;
        if (motion.meanDiff > motionThr) {
          state.stableHits = 0;
          setStatus('⏳ Đang chờ hiệu ứng game dừng hẳn...', 'active');
          return;
        }
        state.stableHits++;

        // Skip if board hasn't changed meaningfully since last solve
        if (state.lastSolvedSig) {
          const diff = sigMetrics(sig, state.lastSolvedSig);
          const unchanged = (curGame && curGame.liveSensitive)
            ? (diff.meanDiff <= 0.55 && diff.changedRatio <= 0.007)
            : (diff.meanDiff <= 2.3);
          if (unchanged) {
            return;
          }
        }
        if (state.lastSolvedSig && state.stableHits < 1) {
          return;
        }
      }
    } else {
      state.prevSig = sig;
    }

    state.busy = true;
    try {
      let targetGameId = curGameId;
      let targetCanvas = canvas;
      let fallbackRect = null;
      let autoCroppedInfo = '';
      let switchedGame = false;
      let usedLockedAutoRoi = false;

      // Fast zero-jitter path: if we already locked onto the current game's exact viewport in this tab
      // and the screen didn't jump to a totally different scene, reuse the EXACT same tight crop!
      const hasLockedHint = Boolean(
        !forceSnap &&
        state.autoRoiHint &&
        state.autoRoiHint.srcW === canvas.width &&
        state.autoRoiHint.srcH === canvas.height &&
        state.autoRoiHint.gameId === curGameId
      );
      const sceneJump = state.lastSolvedSig ? sigMetrics(sig, state.lastSolvedSig).meanDiff : 0;

      if (hasLockedHint && sceneJump < 16.0 && curGame && typeof curGame.analyzeFromCanvas === 'function') {
        const lockRect = state.autoRoiHint.tightRect;
        if (lockRect && (lockRect.w < canvas.width * 0.94 || lockRect.h < canvas.height * 0.94)) {
          targetCanvas = cropCanvasToRect(canvas, lockRect);
          autoCroppedInfo = ` · Tự khoanh ${lockRect.w}×${lockRect.h}`;
        }
        usedLockedAutoRoi = true;
      }

      const runAutoDetect = () => {
        if (!window.PuzzleAutoDetect) return null;
        const fullImgData = frameCtx.getImageData(0, 0, canvas.width, canvas.height);
        const hintRect = (
          !forceRedetect &&
          state.autoRoiHint &&
          state.autoRoiHint.srcW === canvas.width &&
          state.autoRoiHint.srcH === canvas.height
        ) ? state.autoRoiHint.region : null;

        if (state.autoGameDetect || forceRedetect) {
          return window.PuzzleAutoDetect.detectGameAndRegion(fullImgData, {
            preferredGameId: forceRedetect ? null : curGameId,
            hintRect
          });
        }
        return window.PuzzleAutoDetect.findBestRegionForGame(fullImgData, curGameId, { hintRect });
      };

      let res = null;
      let ok = false;
      let unchanged = false;

      // 1. Try locked zero-jitter crop first (ultra-fast for Lật Thẻ 160ms, Pokemon, Line 98, etc.)
      if (usedLockedAutoRoi) {
        if ((!curGame.liveSensitive && !isFast) || forceSnap) {
          setStatus(`⚡ Đang phân tích ${curGame.name}${autoCroppedInfo}...`, 'active');
        }
        res = await curGame.analyzeFromCanvas(targetCanvas, { isLive: !forceSnap });
        ok = typeof res === 'object' && res !== null ? Boolean(res.ok) : Boolean(res);
        unchanged = typeof res === 'object' && res !== null && Boolean(res.unchanged);
        if (!ok) {
          // Board disappeared or user switched to another game -> fall through to full AutoDetect!
          state.autoRoiHint = null;
          usedLockedAutoRoi = false;
        }
      }

      // 2. Full Auto-Stage Crop + 7-Game Auto-Identifier
      if (!usedLockedAutoRoi) {
        const detected = runAutoDetect();
        if (detected && detected.matched) {
          targetGameId = detected.gameId;
          if (targetGameId !== curGameId && window.PuzzleHub && typeof window.PuzzleHub.setActiveGame === 'function') {
            switchedGame = true;
            window.PuzzleHub.setActiveGame(targetGameId, { fromAutoDetect: true });
            restartPollTimer();
          }

          const tight = detected.tightRect;
          const isTightCropped = tight && (tight.w < canvas.width * 0.94 || tight.h < canvas.height * 0.94);
          if (isTightCropped) {
            targetCanvas = cropCanvasToRect(canvas, tight);
            autoCroppedInfo = ` · Tự khoanh ${tight.w}×${tight.h}`;
            if (detected.region && (detected.region.w !== tight.w || detected.region.h !== tight.h)) {
              fallbackRect = detected.region;
            }
          } else {
            targetCanvas = canvas;
            autoCroppedInfo = '';
          }

          state.autoRoiHint = {
            tightRect: isTightCropped ? tight : null,
            region: detected.region || null,
            srcW: canvas.width,
            srcH: canvas.height,
            gameId: targetGameId
          };
        } else {
          state.autoRoiHint = null;
          if (!forceSnap && state.autoGameDetect) {
            setStatus('🔴 Đang theo dõi tab · Tự động chờ phát hiện màn chơi...', 'active');
            return;
          }
        }

        const game = window.PuzzleHub && window.PuzzleHub.games ? window.PuzzleHub.games[targetGameId] : null;
        if (!game || typeof game.analyzeFromCanvas !== 'function') return;

        if ((!game.liveSensitive && !game.fastLive) || forceSnap || switchedGame) {
          setStatus(
            switchedGame
              ? `🤖 Tự nhận diện ${game.name} · Đang giải tối ưu...`
              : `⚡ Đang phân tích ${game.name}${autoCroppedInfo}...`,
            'active'
          );
        }

        res = await game.analyzeFromCanvas(targetCanvas, { isLive: !forceSnap });
        ok = typeof res === 'object' && res !== null ? Boolean(res.ok) : Boolean(res);
        unchanged = typeof res === 'object' && res !== null && Boolean(res.unchanged);

        // Safety fallback: if tight crop clipped a subtle margin, retry with broader detected stage region
        if (!ok && fallbackRect) {
          const widerCanvas = cropCanvasToRect(canvas, fallbackRect);
          res = await game.analyzeFromCanvas(widerCanvas, { isLive: !forceSnap });
          ok = typeof res === 'object' && res !== null ? Boolean(res.ok) : Boolean(res);
          unchanged = typeof res === 'object' && res !== null && Boolean(res.unchanged);
          if (ok && state.autoRoiHint) {
            state.autoRoiHint.tightRect = fallbackRect;
            autoCroppedInfo = ` · Tự khoanh ${fallbackRect.w}×${fallbackRect.h}`;
          }
        }
      }

      const finalGame = window.PuzzleHub && window.PuzzleHub.games ? window.PuzzleHub.games[targetGameId] : curGame;
      if (ok) {
        state.lastSolvedSig = sig;
        if (finalGame && !finalGame.autoContinuous && !forceSnap) {
          state.autoPausedOnce = true;
          setStatus(`✓ Đã giải xong ${finalGame.name}${autoCroppedInfo} · Tự quét lại khi sang màn/game mới`, 'success');
        } else if (!unchanged && finalGame) {
          const tag = switchedGame ? `🤖 Đã chuyển sang ${finalGame.name}` : `🟢 Live · ${finalGame.name}`;
          setStatus(`${tag}${autoCroppedInfo} (${new Date().toLocaleTimeString('vi-VN')})`, 'success');
        }
        if (!unchanged) refreshHud();
      } else if (forceSnap) {
        if (state.docPipRefs) {
          state.docPipRefs.headline.textContent = '⚠️ Chưa nhận diện được game';
          state.docPipRefs.subline.textContent = 'Hãy đảm bảo màn chơi hiển thị rõ rồi bấm "Detect lại game"';
        }
        setStatus('⚠️ Không nhận diện được bàn cờ trong tab hiện tại (bấm "🔍 Detect lại" hoặc dùng "✂️ Cắt vùng game")', 'warning');
      } else {
        setStatus('🔴 Đang theo dõi tab · Chờ bàn cờ hợp lệ...', 'active');
      }
    } finally {
      state.busy = false;
    }
  }

  // --- ROI Region Cropper ---

  function startCropPreview() {
    if (!state.stream || !els.cropPanel) return;
    state.cropOpen = true;
    els.cropPanel.classList.remove('hidden');
    if (state.cropPreviewTimer) clearInterval(state.cropPreviewTimer);
    const draw = () => {
      if (!state.video || state.video.readyState < 2) return;
      const vw = state.video.videoWidth, vh = state.video.videoHeight;
      const maxW = 720;
      const sc = Math.min(1, maxW / vw);
      const cw = Math.round(vw * sc), ch = Math.round(vh * sc);
      els.cropCanvas.width = cw;
      els.cropCanvas.height = ch;
      const ctx = els.cropCanvas.getContext('2d');
      ctx.drawImage(state.video, 0, 0, cw, ch);

      let rect = state.roi;
      if (state.cropDragging && state.cropStart && state.cropCur) {
        const x0 = Math.min(state.cropStart.x, state.cropCur.x);
        const y0 = Math.min(state.cropStart.y, state.cropCur.y);
        const x1 = Math.max(state.cropStart.x, state.cropCur.x);
        const y1 = Math.max(state.cropStart.y, state.cropCur.y);
        rect = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
      }

      if (rect && rect.w > 0.02 && rect.h > 0.02) {
        ctx.fillStyle = 'rgba(0, 0, 0, 0.52)';
        ctx.fillRect(0, 0, cw, ch);
        const rx = rect.x * cw, ry = rect.y * ch, rw = rect.w * cw, rh = rect.h * ch;
        ctx.drawImage(state.video, rect.x * vw, rect.y * vh, rect.w * vw, rect.h * vh, rx, ry, rw, rh);
        ctx.strokeStyle = '#22d3ee';
        ctx.lineWidth = 3;
        ctx.strokeRect(rx, ry, rw, rh);
      }
    };
    draw();
    state.cropPreviewTimer = setInterval(draw, 140);
  }

  function stopCropPreview() {
    state.cropOpen = false;
    state.cropDragging = false;
    if (state.cropPreviewTimer) {
      clearInterval(state.cropPreviewTimer);
      state.cropPreviewTimer = null;
    }
    if (els.cropPanel) els.cropPanel.classList.add('hidden');
  }

  function normMousePos(canvas, e) {
    const r = canvas.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)),
      y: Math.max(0, Math.min(1, (e.clientY - r.top) / r.height))
    };
  }

  if (els.cropCanvas) {
    els.cropCanvas.addEventListener('mousedown', (e) => {
      state.cropDragging = true;
      state.cropStart = normMousePos(els.cropCanvas, e);
      state.cropCur = state.cropStart;
    });
    els.cropCanvas.addEventListener('mousemove', (e) => {
      if (!state.cropDragging) return;
      state.cropCur = normMousePos(els.cropCanvas, e);
    });
    window.addEventListener('mouseup', () => {
      if (!state.cropDragging) return;
      state.cropDragging = false;
      if (state.cropStart && state.cropCur) {
        const x0 = Math.min(state.cropStart.x, state.cropCur.x);
        const y0 = Math.min(state.cropStart.y, state.cropCur.y);
        const w = Math.abs(state.cropCur.x - state.cropStart.x);
        const h = Math.abs(state.cropCur.y - state.cropStart.y);
        if (w > 0.08 && h > 0.08) {
          state.roi = { x: x0, y: y0, w, h };
          state.lastSolvedSig = null;
          state.autoPausedOnce = false;
        }
      }
    });
  }

  // --- Always-On-Top Floating Picture-in-Picture HUD (coupled with Live Capture) ---

  async function openFloatingHud(silent = false) {
    if ((state.docPipWin && !state.docPipWin.closed) || document.pictureInPictureElement) {
      refreshHud();
      return true;
    }

    // Prefer Document Picture-in-Picture (Chrome/Edge 116+) for real interactive Always-On-Top HUD!
    if ('documentPictureInPicture' in window) {
      try {
        const pipWin = await window.documentPictureInPicture.requestWindow({
          width: 440,
          height: 480
        });
        setupDocumentPipWindow(pipWin);
        return true;
      } catch (err) {
        // Fallback cleanly to video PiP below
      }
    }

    // Universal fallback: Canvas captureStream -> video.requestPictureInPicture() (Safari & older Chrome)
    return openVideoPipFallback(silent);
  }

  function setupDocumentPipWindow(pipWin) {
    state.docPipWin = pipWin;
    const doc = pipWin.document;
    doc.title = 'Puzzle Bot — Gợi ý tối ưu';

    const style = doc.createElement('style');
    style.textContent = `
      * { box-sizing: border-box; margin: 0; padding: 0; }
      body {
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        background: #071923; color: #eaf6ff; padding: 10px;
        display: flex; flex-direction: column; gap: 8px; height: 100vh; overflow: hidden;
      }
      .top { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
      .title { font-weight: 700; font-size: 0.92rem; color: #7dd3fc; }
      .pill { font-size: 0.72rem; padding: 2px 8px; border-radius: 999px; background: rgba(34,211,238,0.16); color: #67e8f9; border: 1px solid rgba(34,211,238,0.35); }
      .pill.live { background: rgba(34,197,94,0.18); color: #86efac; border-color: rgba(34,197,94,0.45); }
      .callout {
        background: rgba(16, 45, 62, 0.9); border: 1.5px solid #22d3ee; border-radius: 10px;
        padding: 8px 10px; text-align: center;
      }
      .headline { font-size: 1.02rem; font-weight: 800; color: #ffffff; }
      .subline { font-size: 0.78rem; color: #9ec5db; margin-top: 3px; line-height: 1.3; }
      .stage {
        flex: 1; min-height: 0; display: flex; align-items: center; justify-content: center;
        background: #06141d; border: 1px solid rgba(125,211,252,0.2); border-radius: 10px; overflow: hidden; padding: 4px;
      }
      canvas { max-width: 100%; max-height: 100%; object-fit: contain; display: block; border-radius: 6px; }
      .controls { display: flex; align-items: center; justify-content: center; }
      button {
        width: 100%;
        background: #0f2c3d; color: #eaf6ff; border: 1px solid rgba(125,211,252,0.4);
        border-radius: 8px; padding: 7px 12px; font-size: 0.84rem; font-weight: 700; cursor: pointer;
      }
      button:hover { background: #164159; border-color: #22d3ee; color: #ffffff; }
    `;
    doc.head.appendChild(style);

    doc.body.innerHTML = `
      <div class="top">
        <span class="title" id="pipTitle">Puzzle Bot</span>
        <span class="pill live" id="pipBadge">🔴 LIVE</span>
      </div>
      <div class="callout">
        <div class="headline" id="pipHeadline">Đang nhận diện game...</div>
        <div class="subline" id="pipSubline">Tự động nhận diện trò chơi &amp; hiển thị cách tối ưu nhất</div>
      </div>
      <div class="stage"><canvas id="pipCanvas"></canvas></div>
      <div class="controls">
        <button id="pipRedetect">🔍 Detect lại game</button>
      </div>
    `;

    state.docPipRefs = {
      title: doc.getElementById('pipTitle'),
      badge: doc.getElementById('pipBadge'),
      headline: doc.getElementById('pipHeadline'),
      subline: doc.getElementById('pipSubline'),
      canvas: doc.getElementById('pipCanvas'),
      redetect: doc.getElementById('pipRedetect')
    };

    state.docPipRefs.redetect.addEventListener('click', () => {
      redetectGame();
    });

    // Closing PiP automatically stops Live Capture (unified toggle!)
    pipWin.addEventListener('pagehide', () => {
      state.docPipWin = null;
      state.docPipRefs = null;
      if (!state.stopping && state.stream) {
        stopCapture();
      } else {
        updateToolbarUI();
      }
    });

    updateToolbarUI();
    refreshHud();
  }

  async function openVideoPipFallback(silent = false) {
    if (!document.pictureInPictureEnabled) {
      if (!silent) setStatus('Trình duyệt không hỗ trợ cửa sổ nổi Picture-in-Picture.', 'warning');
      return false;
    }
    try {
      if (!state.videoPipCanvas) {
        state.videoPipCanvas = document.createElement('canvas');
        state.videoPipCanvas.width = 540;
        state.videoPipCanvas.height = 660;
      }
      renderVideoPipCanvas();
      if (!state.videoPipEl) {
        const v = document.createElement('video');
        v.muted = true;
        v.playsInline = true;
        v.style.position = 'fixed';
        v.style.width = '1px';
        v.style.height = '1px';
        v.style.opacity = '0';
        v.style.pointerEvents = 'none';
        document.body.appendChild(v);
        v.srcObject = state.videoPipCanvas.captureStream(5);
        v.addEventListener('leavepictureinpicture', () => {
          if (!state.stopping && state.stream) {
            stopCapture();
          } else {
            updateToolbarUI();
          }
        });
        state.videoPipEl = v;
      }
      await state.videoPipEl.play();
      await state.videoPipEl.requestPictureInPicture();
      updateToolbarUI();
      refreshHud();
      return true;
    } catch (err) {
      if (!silent) {
        setStatus(`Không thể mở cửa sổ nổi: ${err ? err.message : 'Trình duyệt chặn PiP'}`, 'warning');
      }
      return false;
    }
  }

  function renderVideoPipCanvas() {
    const c = state.videoPipCanvas;
    if (!c) return;
    const ctx = c.getContext('2d');
    const W = c.width, H = c.height;
    ctx.fillStyle = '#071923';
    ctx.fillRect(0, 0, W, H);

    const g = getActiveGameObj();
    const snap = g && g.getHudSnapshot ? g.getHudSnapshot() : null;
    const title = snap ? snap.title : 'Puzzle Bot';
    const headline = snap ? snap.headline : 'Chưa có dữ liệu';
    const subline = snap ? snap.subline : '';

    // Header banner
    ctx.fillStyle = '#102d3e';
    ctx.fillRect(14, 14, W - 28, 108);
    ctx.strokeStyle = '#22d3ee';
    ctx.lineWidth = 2;
    ctx.strokeRect(14, 14, W - 28, 108);

    ctx.fillStyle = '#7dd3fc';
    ctx.font = '700 18px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(title + (state.stream ? ' · LIVE' : ''), 28, 42);

    ctx.fillStyle = '#ffffff';
    ctx.font = '800 22px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillText(headline.slice(0, 38), 28, 76);

    ctx.fillStyle = '#9ec5db';
    ctx.font = '500 15px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillText(subline.slice(0, 56), 28, 104);

    // Mirror board canvas
    if (snap && snap.canvasEl && snap.canvasEl.width > 0 && snap.canvasEl.height > 0) {
      const boxX = 14, boxY = 136, boxW = W - 28, boxH = H - 150;
      const sc = Math.min(boxW / snap.canvasEl.width, boxH / snap.canvasEl.height);
      const dw = Math.round(snap.canvasEl.width * sc);
      const dh = Math.round(snap.canvasEl.height * sc);
      const dx = Math.round(boxX + (boxW - dw) / 2);
      const dy = Math.round(boxY + (boxH - dh) / 2);
      ctx.drawImage(snap.canvasEl, dx, dy, dw, dh);
    }
  }

  function refreshHud() {
    const g = getActiveGameObj();
    const snap = g && g.getHudSnapshot ? g.getHudSnapshot() : null;

    if (state.docPipWin && !state.docPipWin.closed && state.docPipRefs) {
      const r = state.docPipRefs;
      r.title.textContent = snap ? snap.title : 'Puzzle Bot';
      r.badge.textContent = state.stream ? (state.paused ? '⏸ Tạm dừng' : '🔴 LIVE') : '📌 Đã ghim';
      r.badge.className = 'pill' + (state.stream && !state.paused ? ' live' : '');
      r.headline.textContent = snap ? snap.headline : 'Đang chờ nhận diện game...';
      r.subline.textContent = snap ? snap.subline : '';
      r.redetect.style.display = state.stream ? '' : 'none';

      if (snap && snap.canvasEl && snap.canvasEl.width > 0 && snap.canvasEl.height > 0) {
        r.canvas.width = snap.canvasEl.width;
        r.canvas.height = snap.canvasEl.height;
        r.canvas.getContext('2d').drawImage(snap.canvasEl, 0, 0);
      }
    }

    if (document.pictureInPictureElement && state.videoPipCanvas) {
      renderVideoPipCanvas();
    }
  }

  // --- Toolbar UI State ---

  function updateToolbarUI() {
    const running = Boolean(state.stream);

    if (els.toggleBtn) {
      els.toggleBtn.textContent = running ? '⏹ Tắt Live + PiP' : '📺 Bật Live + PiP';
      els.toggleBtn.classList.toggle('btn-danger-active', running);
      els.toggleBtn.classList.toggle('btn-primary', !running);
    }
    if (els.redetectBtn) els.redetectBtn.disabled = !running;
    if (els.pauseBtn) {
      els.pauseBtn.disabled = !running;
      els.pauseBtn.textContent = state.paused ? '▶ Tiếp tục quét' : '⏸ Tạm dừng quét';
    }
    if (els.cropBtn) els.cropBtn.disabled = !running;
  }

  // --- Event Wiring ---

  if (els.toggleBtn) {
    els.toggleBtn.addEventListener('click', () => {
      if (state.stream) stopCapture();
      else startCapture();
    });
  }
  if (els.redetectBtn) {
    els.redetectBtn.addEventListener('click', () => {
      redetectGame();
    });
  }
  if (els.pauseBtn) {
    els.pauseBtn.addEventListener('click', () => {
      state.paused = !state.paused;
      if (!state.paused) state.autoPausedOnce = false;
      updateToolbarUI();
      setStatus(state.paused ? '⏸ Đã tạm dừng tự động quét' : '🔴 Đang theo dõi màn hình...', state.paused ? 'warning' : 'active');
    });
  }
  if (els.cropBtn) {
    els.cropBtn.addEventListener('click', () => {
      if (state.cropOpen) stopCropPreview();
      else startCropPreview();
    });
  }
  if (els.cropResetBtn) {
    els.cropResetBtn.addEventListener('click', () => {
      state.roi = null;
      state.autoRoiHint = null;
      state.lastSolvedSig = null;
      state.autoPausedOnce = false;
      const g = getActiveGameObj();
      if (g && typeof g.onLiveReset === 'function') g.onLiveReset();
    });
  }
  if (els.cropDoneBtn) {
    els.cropDoneBtn.addEventListener('click', () => {
      stopCropPreview();
      state.autoRoiHint = null;
      const g = getActiveGameObj();
      if (g && typeof g.onLiveReset === 'function') g.onLiveReset();
      if (state.stream) {
        state.autoPausedOnce = false;
        tick(true);
      }
    });
  }
  if (els.autoGameCheck) {
    els.autoGameCheck.addEventListener('change', () => {
      state.autoGameDetect = els.autoGameCheck.checked;
      state.autoRoiHint = null;
      state.lastSolvedSig = null;
      state.autoPausedOnce = false;
      if (state.stream && !state.paused) {
        setStatus(
          state.autoGameDetect
            ? '🤖 Đã bật tự nhận diện game & tự khoanh vùng trong tab'
            : '🎯 Đã tắt tự đổi game (chỉ tự khoanh vùng cho game đang chọn)',
          'active'
        );
        setTimeout(() => tick(true), 120);
      }
    });
  }
  if (els.intervalSelect) {
    els.intervalSelect.addEventListener('change', () => {
      state.intervalMs = parseInt(els.intervalSelect.value, 10) || 450;
      restartPollTimer();
    });
  }

  function setIntervalMs(ms) {
    const val = Math.max(150, parseInt(ms, 10) || 450);
    state.intervalMs = val;
    if (els.intervalSelect) {
      const opt = Array.from(els.intervalSelect.options).find((o) => parseInt(o.value, 10) === val);
      if (opt) els.intervalSelect.value = String(val);
    }
    restartPollTimer();
  }

  // Reset solved signature & refresh floating HUD when user manually switches game tabs
  if (window.PuzzleHub) {
    window.PuzzleHub.listeners.push((gameId, opts) => {
      if (opts && opts.fromAutoDetect) {
        restartPollTimer();
        refreshHud();
        return;
      }
      state.lastSolvedSig = null;
      state.autoPausedOnce = false;
      state.autoRoiHint = null;
      restartPollTimer();
      refreshHud();
      if (state.stream && !state.paused) {
        setTimeout(() => tick(false), 180);
      }
    });
  }

  window.LiveCapture = {
    refreshHud,
    startCapture,
    stopCapture,
    redetectGame,
    setIntervalMs,
    isRunning: () => Boolean(state.stream)
  };

  updateToolbarUI();
})();
