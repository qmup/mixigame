(function () {
  'use strict';

  const els = {
    dropzone: document.getElementById('jsDropzone'),
    fileInput: document.getElementById('jsFileInput'),
    progressiveCheck: document.getElementById('jsProgressiveCheck'),
    showLabelsCheck: document.getElementById('jsShowLabelsCheck'),
    seamlessCheck: document.getElementById('jsSeamlessCheck'),
    statusBanner: document.getElementById('jsStatusBanner'),
    workspace: document.getElementById('jsWorkspace'),
    sourceCanvas: document.getElementById('jsSourceCanvas'),
    reconCanvas: document.getElementById('jsReconCanvas'),
    diagBadge: document.getElementById('jsDiagBadge'),
    solveBadge: document.getElementById('jsSolveBadge'),
    resolveBtn: document.getElementById('jsResolveBtn'),
    swapModeBtn: document.getElementById('jsSwapModeBtn'),
    playbackBar: document.getElementById('jsPlaybackBar'),
    firstStepBtn: document.getElementById('jsFirstStepBtn'),
    prevStepBtn: document.getElementById('jsPrevStepBtn'),
    nextStepBtn: document.getElementById('jsNextStepBtn'),
    autoPlayBtn: document.getElementById('jsAutoPlayBtn'),
    stepCounter: document.getElementById('jsStepCounter'),
    currentMoveCallout: document.getElementById('jsCurrentMoveCallout'),
    movesSection: document.getElementById('jsMovesSection'),
    movesHeading: document.getElementById('jsMovesHeading'),
    movesList: document.getElementById('jsMovesList'),
    copyMovesBtn: document.getElementById('jsCopyMovesBtn')
  };

  // Distinct row badge colors (for up to 12 rows)
  const ROW_COLORS = [
    '#ef4444', '#f97316', '#eab308', '#22c55e',
    '#06b6d4', '#3b82f6', '#a855f7', '#ec4899',
    '#14b8a6', '#f43f5e', '#84cc16', '#6366f1'
  ];

  const state = {
    img: null,
    imageData: null,
    vision: null,
    solution: null,
    solving: false,
    stepIdx: 0,       // 0 .. totalSteps - 1 (highlights current step!)
    swapMode: false,
    swapFirst: null,  // { r, c }
    autoTimer: null,
    reconCache: null  // cached seamless ImageData for fast overlay redraws
  };

  function isActiveGame() {
    return !window.PuzzleHub || window.PuzzleHub.activeGame === 'game1';
  }

  function showStatus(msg, type = 'info') {
    els.statusBanner.textContent = msg;
    els.statusBanner.className = `status-banner ${type}`;
    els.statusBanner.classList.remove('hidden');
  }

  function stopAutoPlay() {
    if (state.autoTimer) {
      clearInterval(state.autoTimer);
      state.autoTimer = null;
      els.autoPlayBtn.textContent = '▶ Tự chạy';
    }
  }

  function roundRectPath(ctx, x, y, w, h, r) {
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') ctx.roundRect(x, y, w, h, r);
    else ctx.rect(x, y, w, h);
  }

  // --- Image Loading ---

  function handleFile(file) {
    if (!file || !file.type.startsWith('image/')) {
      showStatus('Vui lòng chọn tệp ảnh hợp lệ (PNG, JPG, WebP...).', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        state.img = img;
        analyzeAndSolve(4);
      };
      img.onerror = () => showStatus('Không thể đọc ảnh này.', 'error');
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  }

  async function analyzeAndSolve(trials = 4, srcCanvas = null, isLive = false) {
    if ((!state.img && !srcCanvas) || state.solving) return false;
    stopAutoPlay();
    state.solving = true;
    state.swapFirst = null;
    els.resolveBtn.disabled = true;

    let w, h, ctx;
    if (srcCanvas) {
      state.img = srcCanvas;
      w = srcCanvas.width;
      h = srcCanvas.height;
      ctx = srcCanvas.getContext('2d');
      state.imageData = ctx.getImageData(0, 0, w, h);
    } else {
      const maxDim = 1600;
      const scale = Math.min(1, maxDim / Math.max(state.img.width, state.img.height));
      w = Math.max(1, Math.round(state.img.width * scale));
      h = Math.max(1, Math.round(state.img.height * scale));
      const off = document.createElement('canvas');
      off.width = w; off.height = h;
      ctx = off.getContext('2d');
      ctx.drawImage(state.img, 0, 0, w, h);
      state.imageData = ctx.getImageData(0, 0, w, h);
    }

    els.dropzone.classList.add('compact');
    els.workspace.classList.remove('hidden');
    if (!isLive) showStatus('Đang quét lưới mảnh ghép và hình dạng khuyết/lồi...', 'info');

    const det = JigsawVision.analyzeJigsawImage(state.imageData);
    state.vision = det;

    if (!det.ok) {
      state.solving = false;
      els.resolveBtn.disabled = false;
      if (!isLive) {
        state.solution = null;
        drawSourceCanvas();
        showStatus(det.error, 'error');
      }
      return false;
    }

    els.diagBadge.textContent = `${det.pieces.length} mảnh · Lưới ${det.R}×${det.C}`;
    drawSourceCanvas();

    const sol = await JigsawSolver.solveAsync(det, { trials }, (msg) => showStatus(msg, 'info'));
    state.solving = false;
    els.resolveBtn.disabled = false;

    if (!sol.solved) {
      if (!isLive) {
        state.solution = null;
        els.playbackBar.classList.add('hidden');
        els.movesSection.classList.add('hidden');
        els.solveBadge.classList.add('hidden');
        showStatus(sol.error || 'Không tìm được cách ghép phù hợp.', 'error');
      }
      return false;
    }

    state.solution = sol;
    state.stepIdx = 0;
    buildReconstructedCache();

    const isSwapMode = Boolean(sol.minSwaps);
    const moveCount = isSwapMode ? sol.minSwaps.length : Math.max(0, sol.assemblySteps.length - 1);
    const modeLabel = isSwapMode ? `${moveCount} lượt đổi chỗ tối thiểu` : `${moveCount} bước ghép tối ưu`;

    els.solveBadge.textContent = `${sol.R}×${sol.C} · ${modeLabel} · ${(sol.elapsedMs / 1000).toFixed(2)}s`;
    els.solveBadge.className = 'badge success';
    els.solveBadge.classList.remove('hidden');

    showStatus(
      `Đã ghép xong toàn bộ ${det.pieces.length} mảnh (${sol.R}×${sol.C}, khớp ${sol.bestBuddies}/${sol.totalSeams} cạnh Best-Buddy) trong ${(sol.elapsedMs / 1000).toFixed(2)} giây. Dùng phím ← / → để đi từng bước!`,
      'success'
    );

    els.playbackBar.classList.remove('hidden');
    els.movesSection.classList.remove('hidden');
    els.movesHeading.textContent = isSwapMode
      ? `Danh sách tối thiểu ${moveCount} lượt đổi chỗ`
      : `Danh sách ghép nối ngắn nhất (${sol.assemblySteps.length} mảnh · ${moveCount} lần ghép)`;

    renderMovesList();
    updateUI();
    return true;
  }

  // --- Seamless Photo Compositing ---

  function buildReconstructedCache() {
    if (!state.vision || !state.solution || !state.imageData) {
      state.reconCache = null;
      return;
    }
    const { pieces, coreW, coreH, bg, fgThresh, uTab, hasBevel } = state.vision;
    const { R, C, grid } = state.solution;
    const srcW = state.imageData.width;
    const srcH = state.imageData.height;
    const src = state.imageData.data;
    const seamless = els.seamlessCheck.checked;

    const cw = Math.round(coreW);
    const ch = Math.round(coreH);
    const outW = cw * C;
    const outH = ch * R;
    const outData = new ImageData(outW, outH);
    const dst = outData.data;

    // Track filled mask for seamless compositing
    const filled = new Uint8Array(outW * outH);
    const isBgPx = (r, g, b) =>
      Math.abs(r - bg[0]) + Math.abs(g - bg[1]) + Math.abs(b - bg[2]) <= fgThresh + 6;

    // Pass 1: Copy core interior of every piece
    for (let r = 0; r < R; r++) {
      for (let c = 0; c < C; c++) {
        const p = pieces[grid[r][c]];
        const sx0 = Math.round(p.xL);
        const sy0 = Math.round(p.yT);
        for (let dy = 0; dy < ch; dy++) {
          const yy = r * ch + dy;
          const sy = Math.max(0, Math.min(srcH - 1, sy0 + dy));
          for (let dx = 0; dx < cw; dx++) {
            const xx = c * cw + dx;
            const sx = Math.max(0, Math.min(srcW - 1, sx0 + dx));
            const sp = (sy * srcW + sx) * 4;
            const dp = (yy * outW + xx) * 4;
            const rr = src[sp], gg = src[sp + 1], bb = src[sp + 2];
            dst[dp] = rr; dst[dp + 1] = gg; dst[dp + 2] = bb; dst[dp + 3] = 255;
            if (!seamless || !isBgPx(rr, gg, bb)) {
              filled[yy * outW + xx] = 1;
            }
          }
        }
      }
    }

    if (seamless) {
      // Pass 2: Composite protruding tabs (+1) over neighboring blank cavities!
      const margin = Math.round(uTab + 3);
      for (let r = 0; r < R; r++) {
        for (let c = 0; c < C; c++) {
          const p = pieces[grid[r][c]];
          const sx0 = Math.round(p.xL);
          const sy0 = Math.round(p.yT);

          const copyTabBox = (dx0, dy0, dx1, dy1) => {
            for (let dy = dy0; dy <= dy1; dy++) {
              const yy = r * ch + dy;
              if (yy < 0 || yy >= outH) continue;
              const sy = sy0 + dy;
              if (sy < 0 || sy >= srcH) continue;
              for (let dx = dx0; dx <= dx1; dx++) {
                const xx = c * cw + dx;
                if (xx < 0 || xx >= outW) continue;
                const sx = sx0 + dx;
                if (sx < 0 || sx >= srcW) continue;
                const sp = (sy * srcW + sx) * 4;
                const rr = src[sp], gg = src[sp + 1], bb = src[sp + 2];
                // Only paint foreground tab pixels onto unfilled blank spots (or inner bevel margin)
                if (!filled[yy * outW + xx] && !isBgPx(rr, gg, bb)) {
                  const dp = (yy * outW + xx) * 4;
                  dst[dp] = rr; dst[dp + 1] = gg; dst[dp + 2] = bb; dst[dp + 3] = 255;
                  filled[yy * outW + xx] = 1;
                }
              }
            }
          };

          const midX0 = Math.round(cw * 0.22), midX1 = Math.round(cw * 0.78);
          const midY0 = Math.round(ch * 0.22), midY1 = Math.round(ch * 0.78);
          if (p.e.R === 1) copyTabBox(cw - 1, midY0, cw + margin, midY1);
          if (p.e.L === 1) copyTabBox(-margin, midY0, 1, midY1);
          if (p.e.B === 1) copyTabBox(midX0, ch - 1, midX1, ch + margin);
          if (p.e.T === 1) copyTabBox(midX0, -margin, midX1, 1);
        }
      }

      // Pass 3: Smoothly inpaint any remaining 1-2px gap between tab bevel & blank bevel
      for (let iter = 0; iter < 3; iter++) {
        const nextFilled = Uint8Array.from(filled);
        for (let y = 1; y < outH - 1; y++) {
          for (let x = 1; x < outW - 1; x++) {
            const idx = y * outW + x;
            if (filled[idx]) continue;
            let rs = 0, gs = 0, bs = 0, cnt = 0;
            const nbrs = [idx - 1, idx + 1, idx - outW, idx + outW];
            for (const ni of nbrs) {
              if (filled[ni]) {
                rs += dst[ni * 4]; gs += dst[ni * 4 + 1]; bs += dst[ni * 4 + 2]; cnt++;
              }
            }
            if (cnt > 0) {
              dst[idx * 4] = Math.round(rs / cnt);
              dst[idx * 4 + 1] = Math.round(gs / cnt);
              dst[idx * 4 + 2] = Math.round(bs / cnt);
              dst[idx * 4 + 3] = 255;
              nextFilled[idx] = 1;
            }
          }
        }
        filled.set(nextFilled);
      }

      // Subtle bevel softening right along seam lines when hasBevel
      if (hasBevel) {
        // Keep subtle visual polish without blurring image details
      }
    }

    const off = document.createElement('canvas');
    off.width = outW;
    off.height = outH;
    off.getContext('2d').putImageData(outData, 0, 0);
    state.reconCache = { canvas: off, cw, ch, outW, outH };
  }

  // --- Active Step Helpers ---

  function getTotalSteps() {
    if (!state.solution) return 0;
    return state.solution.minSwaps ? state.solution.minSwaps.length : state.solution.assemblySteps.length;
  }

  function getActiveStep() {
    if (!state.solution) return null;
    if (state.solution.minSwaps) {
      return state.solution.minSwaps[state.stepIdx] || null;
    }
    return state.solution.assemblySteps[state.stepIdx] || null;
  }

  // --- Drawing Source Tray Canvas ---

  function drawSourceCanvas() {
    if (!state.img || !state.imageData) return;
    const canvas = els.sourceCanvas;
    const w = state.imageData.width;
    const h = state.imageData.height;
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(state.img, 0, 0, w, h);

    if (!state.vision || !state.vision.ok) return;
    const { pieces, coreW, coreH } = state.vision;
    const active = getActiveStep();
    const showLabels = els.showLabelsCheck.checked;
    const isSwap = Boolean(state.solution && state.solution.minSwaps);

    for (let i = 0; i < pieces.length; i++) {
      const p = pieces[i];
      const target = state.solution ? state.solution.targetOf[i] : null;
      const isActiveSrc = active && (isSwap ? (active.pieceA === i || active.pieceB === i) : active.pieceId === i);

      // Dim pieces already placed before current step when progressive mode is on
      let isPlacedEarlier = false;
      if (state.solution && !isSwap && els.progressiveCheck.checked && target) {
        const pieceOrder = target.r * state.solution.C + target.c;
        if (pieceOrder < state.stepIdx) isPlacedEarlier = true;
      }

      if (isPlacedEarlier) {
        ctx.fillStyle = 'rgba(7, 25, 35, 0.62)';
        ctx.fillRect(p.xL - 3, p.yT - 3, coreW + 6, coreH + 6);
      }

      if (isActiveSrc) {
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = Math.max(4, Math.round(w / 220));
        ctx.strokeRect(p.xL - 6, p.yT - 6, coreW + 12, coreH + 12);
        // Subtle glow fill
        ctx.fillStyle = 'rgba(245, 158, 11, 0.18)';
        ctx.fillRect(p.xL - 6, p.yT - 6, coreW + 12, coreH + 12);
      } else if (target) {
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
        ctx.lineWidth = 1;
        ctx.strokeRect(p.xL, p.yT, coreW, coreH);
      }

      if (target && (showLabels || isActiveSrc)) {
        const label = `${target.r + 1}-${target.c + 1}`;
        const fontSize = Math.max(12, Math.round(coreW * 0.28));
        ctx.font = `700 ${fontSize}px -apple-system, BlinkMacSystemFont, sans-serif`;
        const tw = ctx.measureText(label).width;
        const bw = tw + 10;
        const bh = fontSize + 6;
        const bx = Math.round(p.cx - bw / 2);
        const by = Math.round(p.cy - bh / 2);

        ctx.fillStyle = isActiveSrc ? '#f59e0b' : ROW_COLORS[target.r % ROW_COLORS.length];
        ctx.globalAlpha = isPlacedEarlier ? 0.45 : 0.92;
        roundRectPath(ctx, bx, by, bw, bh, 5);
        ctx.fill();
        ctx.globalAlpha = 1.0;

        ctx.fillStyle = isActiveSrc ? '#06141d' : '#ffffff';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, bx + bw / 2, by + bh / 2 + 0.5);
      }
    }
  }

  // --- Drawing Reconstructed Puzzle Canvas ---

  function drawReconCanvas() {
    if (!state.reconCache || !state.solution) return;
    const { canvas: cacheCanvas, cw, ch, outW, outH } = state.reconCache;
    const { R, C, grid } = state.solution;
    const { pieces } = state.vision;
    const active = getActiveStep();
    const isSwap = Boolean(state.solution.minSwaps);
    const progressive = els.progressiveCheck.checked && !isSwap;
    const showLabels = els.showLabelsCheck.checked;

    // Render at crisp 2x display scale when small so labels stay super readable
    const scale = outW < 640 ? 2 : 1;
    const canvas = els.reconCanvas;
    canvas.width = outW * scale;
    canvas.height = outH * scale;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;

    ctx.drawImage(cacheCanvas, 0, 0, canvas.width, canvas.height);

    const scw = cw * scale;
    const sch = ch * scale;

    // Progressive mask (hide tiles not yet placed at stepIdx)
    if (progressive) {
      for (let r = 0; r < R; r++) {
        for (let c = 0; c < C; c++) {
          const order = r * C + c;
          if (order > state.stepIdx) {
            ctx.fillStyle = 'rgba(7, 25, 35, 0.88)';
            ctx.fillRect(c * scw, r * sch, scw, sch);
          }
        }
      }
    }

    // Subtle grid lines
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
    ctx.lineWidth = Math.max(1, scale);
    for (let r = 1; r < R; r++) {
      ctx.beginPath(); ctx.moveTo(0, r * sch); ctx.lineTo(canvas.width, r * sch); ctx.stroke();
    }
    for (let c = 1; c < C; c++) {
      ctx.beginPath(); ctx.moveTo(c * scw, 0); ctx.lineTo(c * scw, canvas.height); ctx.stroke();
    }

    // Draw tray source coordinates & active highlight
    for (let r = 0; r < R; r++) {
      for (let c = 0; c < C; c++) {
        const pid = grid[r][c];
        const p = pieces[pid];
        const isActiveDst = active && (
          isSwap
            ? ((active.toR === r && active.toC === c) || (active.fromR === r && active.fromC === c))
            : (active.targetR === r && active.targetC === c)
        );
        const isSwapSel = state.swapFirst && state.swapFirst.r === r && state.swapFirst.c === c;

        if (isSwapSel) {
          ctx.strokeStyle = '#f59e0b';
          ctx.lineWidth = 4 * scale;
          ctx.strokeRect(c * scw + 2, r * sch + 2, scw - 4, sch - 4);
        } else if (isActiveDst) {
          ctx.strokeStyle = '#22c55e';
          ctx.lineWidth = 4 * scale;
          ctx.strokeRect(c * scw + 2, r * sch + 2, scw - 4, sch - 4);
          ctx.fillStyle = 'rgba(34, 197, 94, 0.16)';
          ctx.fillRect(c * scw, r * sch, scw, sch);
        }

        if (showLabels || isActiveDst) {
          const order = r * C + c;
          if (progressive && order > state.stepIdx) continue;
          const label = `K${p.trayR + 1}-${p.trayC + 1}`;
          const fontSize = Math.max(10, Math.round(scw * 0.22));
          ctx.font = `700 ${fontSize}px -apple-system, BlinkMacSystemFont, sans-serif`;
          const tw = ctx.measureText(label).width;
          const bw = tw + 8;
          const bh = fontSize + 5;
          const bx = Math.round(c * scw + 4);
          const by = Math.round(r * sch + 4);

          ctx.fillStyle = isActiveDst ? '#22c55e' : 'rgba(6, 20, 29, 0.72)';
          roundRectPath(ctx, bx, by, bw, bh, 4);
          ctx.fill();

          ctx.fillStyle = isActiveDst ? '#06141d' : '#e2f1ff';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(label, bx + bw / 2, by + bh / 2 + 0.5);
        }
      }
    }
  }

  // --- Moves List & Playback UI ---

  function renderMovesList() {
    els.movesList.innerHTML = '';
    if (!state.solution) return;

    if (state.solution.minSwaps) {
      state.solution.minSwaps.forEach((sw, idx) => {
        const el = document.createElement('div');
        el.className = 'move-item';
        el.innerHTML = `
          <span class="move-idx">#${idx + 1}</span>
          <span class="move-arrow">Đổi (${sw.fromR + 1}-${sw.fromC + 1}) ⇄ (${sw.toR + 1}-${sw.toC + 1})</span>
        `;
        el.addEventListener('click', () => { stopAutoPlay(); state.stepIdx = idx; updateUI(); });
        els.movesList.appendChild(el);
      });
    } else {
      state.solution.assemblySteps.forEach((st, idx) => {
        const el = document.createElement('div');
        el.className = 'move-item';
        const rowColor = ROW_COLORS[st.targetR % ROW_COLORS.length];
        el.innerHTML = `
          <span class="move-idx">#${idx + 1}</span>
          <span class="move-arrow">Khay ${st.trayR + 1}-${st.trayC + 1} → Ô ${st.targetR + 1}-${st.targetC + 1}</span>
          <span class="move-color-label">
            <span class="inline-swatch" style="background:${rowColor}"></span>
            H${st.targetR + 1}
          </span>
        `;
        el.addEventListener('click', () => { stopAutoPlay(); state.stepIdx = idx; updateUI(); });
        els.movesList.appendChild(el);
      });
    }
  }

  function updateUI() {
    const total = getTotalSteps();
    els.stepCounter.textContent = `Bước ${Math.min(state.stepIdx + 1, total)} / ${total}`;
    els.firstStepBtn.disabled = state.stepIdx === 0;
    els.prevStepBtn.disabled = state.stepIdx === 0;
    els.nextStepBtn.disabled = state.stepIdx >= total - 1;

    const active = getActiveStep();
    if (active) {
      if (state.solution.minSwaps) {
        els.currentMoveCallout.className = 'move-callout';
        els.currentMoveCallout.innerHTML = `
          <span>Lượt đổi <strong>#${state.stepIdx + 1}</strong>:</span>
          <span>Hoán đổi ô <strong>(${active.fromR + 1}, ${active.fromC + 1})</strong> ⇄ <strong>(${active.toR + 1}, ${active.toC + 1})</strong></span>
        `;
      } else {
        const snapHint = active.snapTo
          ? `ghép ${active.snapTo.dir} ô <strong>(${active.snapTo.r + 1}-${active.snapTo.c + 1})</strong>`
          : 'mảnh neo góc trên-trái đầu tiên';
        els.currentMoveCallout.className = 'move-callout';
        els.currentMoveCallout.innerHTML = `
          <span>Bước <strong>#${active.step}</strong>:</span>
          <span>Lấy mảnh <strong>Khay Hàng ${active.trayR + 1}, Cột ${active.trayC + 1}</strong></span>
          <span>→ đặt vào ô <strong>(${active.targetR + 1}-${active.targetC + 1})</strong> (${snapHint})</span>
        `;
      }
    }

    const items = els.movesList.querySelectorAll('.move-item');
    items.forEach((el, i) => {
      el.classList.toggle('active', i === state.stepIdx);
      el.classList.toggle('passed', i < state.stepIdx);
      if (i === state.stepIdx) el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });

    drawSourceCanvas();
    drawReconCanvas();
    if (window.PuzzleHub && window.PuzzleHub.notifyHudUpdate) window.PuzzleHub.notifyHudUpdate();
  }

  // --- Manual Swap Helper (click 2 tiles on reconstructed canvas to swap) ---

  function rebuildStepsAfterManualSwap() {
    const { R, C, grid } = state.solution;
    const { pieces } = state.vision;
    const targetOf = new Array(pieces.length);
    const assemblySteps = [];
    for (let r = 0; r < R; r++) {
      for (let c = 0; c < C; c++) {
        const pid = grid[r][c];
        targetOf[pid] = { r, c };
        const p = pieces[pid];
        let snapTo = null;
        if (c > 0) snapTo = { r, c: c - 1, dir: 'bên phải' };
        else if (r > 0) snapTo = { r: r - 1, c, dir: 'bên dưới' };
        assemblySteps.push({
          step: assemblySteps.length + 1,
          pieceId: pid,
          trayR: p.trayR,
          trayC: p.trayC,
          targetR: r,
          targetC: c,
          snapTo
        });
      }
    }
    state.solution.targetOf = targetOf;
    state.solution.assemblySteps = assemblySteps;
    buildReconstructedCache();
    renderMovesList();
    updateUI();
  }

  // --- Canvas Click Handlers ---

  els.sourceCanvas.addEventListener('click', (e) => {
    if (!state.vision || !state.solution) return;
    const rect = els.sourceCanvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * els.sourceCanvas.width;
    const y = ((e.clientY - rect.top) / rect.height) * els.sourceCanvas.height;

    const { pieces, coreW, coreH } = state.vision;
    for (let i = 0; i < pieces.length; i++) {
      const p = pieces[i];
      if (x >= p.xL - 8 && x <= p.xR + 8 && y >= p.yT - 8 && y <= p.yB + 8) {
        const t = state.solution.targetOf[i];
        if (t && !state.solution.minSwaps) {
          stopAutoPlay();
          state.stepIdx = t.r * state.solution.C + t.c;
          updateUI();
        }
        break;
      }
    }
  });

  els.reconCanvas.addEventListener('click', (e) => {
    if (!state.reconCache || !state.solution) return;
    const rect = els.reconCanvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * state.reconCache.outW;
    const y = ((e.clientY - rect.top) / rect.height) * state.reconCache.outH;
    const c = Math.max(0, Math.min(state.solution.C - 1, Math.floor(x / state.reconCache.cw)));
    const r = Math.max(0, Math.min(state.solution.R - 1, Math.floor(y / state.reconCache.ch)));

    if (state.swapMode) {
      if (!state.swapFirst) {
        state.swapFirst = { r, c };
        showStatus(`Đã chọn ô (${r + 1}-${c + 1}). Bấm vào ô thứ 2 để hoán đổi vị trí.`, 'info');
        drawReconCanvas();
      } else {
        const a = state.swapFirst;
        state.swapFirst = null;
        if (a.r !== r || a.c !== c) {
          const tmp = state.solution.grid[a.r][a.c];
          state.solution.grid[a.r][a.c] = state.solution.grid[r][c];
          state.solution.grid[r][c] = tmp;
          rebuildStepsAfterManualSwap();
          showStatus(`Đã hoán đổi ô (${a.r + 1}-${a.c + 1}) ⇄ (${r + 1}-${c + 1}).`, 'success');
        } else {
          drawReconCanvas();
        }
      }
    } else if (!state.solution.minSwaps) {
      stopAutoPlay();
      state.stepIdx = r * state.solution.C + c;
      updateUI();
    }
  });

  // --- Event Listeners ---

  els.dropzone.addEventListener('click', () => els.fileInput.click());
  els.dropzone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); els.fileInput.click(); }
  });
  els.fileInput.addEventListener('change', (e) => {
    if (e.target.files && e.target.files[0]) handleFile(e.target.files[0]);
    e.target.value = '';
  });

  ['dragenter', 'dragover'].forEach((evt) => {
    els.dropzone.addEventListener(evt, (e) => { e.preventDefault(); els.dropzone.classList.add('dragover'); });
  });
  ['dragleave', 'drop'].forEach((evt) => {
    els.dropzone.addEventListener(evt, (e) => { e.preventDefault(); els.dropzone.classList.remove('dragover'); });
  });
  els.dropzone.addEventListener('drop', (e) => {
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (file) handleFile(file);
  });

  window.addEventListener('paste', (e) => {
    if (!isActiveGame()) return;
    const items = e.clipboardData && e.clipboardData.items;
    if (!items) return;
    for (const item of items) {
      if (item.type && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) { handleFile(file); break; }
      }
    }
  });

  els.progressiveCheck.addEventListener('change', () => updateUI());
  els.showLabelsCheck.addEventListener('change', () => updateUI());
  els.seamlessCheck.addEventListener('change', () => {
    buildReconstructedCache();
    drawReconCanvas();
  });

  els.resolveBtn.addEventListener('click', () => analyzeAndSolve(8));
  els.swapModeBtn.addEventListener('click', () => {
    state.swapMode = !state.swapMode;
    state.swapFirst = null;
    els.swapModeBtn.textContent = `⇄ Đổi chỗ thủ công: ${state.swapMode ? 'Bật' : 'Tắt'}`;
    els.swapModeBtn.classList.toggle('btn-warning-active', state.swapMode);
    if (state.swapMode) {
      showStatus('Chế độ đổi chỗ thủ công: Bấm lần lượt 2 ô trên ảnh hoàn chỉnh để hoán đổi chúng.', 'info');
    }
    drawReconCanvas();
  });

  els.firstStepBtn.addEventListener('click', () => { stopAutoPlay(); state.stepIdx = 0; updateUI(); });
  els.prevStepBtn.addEventListener('click', () => {
    stopAutoPlay();
    if (state.stepIdx > 0) { state.stepIdx--; updateUI(); }
  });
  els.nextStepBtn.addEventListener('click', () => {
    stopAutoPlay();
    if (state.stepIdx < getTotalSteps() - 1) { state.stepIdx++; updateUI(); }
  });
  els.autoPlayBtn.addEventListener('click', () => {
    const total = getTotalSteps();
    if (!total) return;
    if (state.autoTimer) { stopAutoPlay(); return; }
    if (state.stepIdx >= total - 1) { state.stepIdx = 0; updateUI(); }
    els.autoPlayBtn.textContent = '⏸ Tạm dừng';
    state.autoTimer = setInterval(() => {
      if (state.stepIdx >= getTotalSteps() - 1) { stopAutoPlay(); return; }
      state.stepIdx++;
      updateUI();
    }, 850);
  });

  els.copyMovesBtn.addEventListener('click', async () => {
    if (!state.solution) return;
    let text = '';
    if (state.solution.minSwaps) {
      text = state.solution.minSwaps
        .map((sw, i) => `${i + 1}. Đổi ô (${sw.fromR + 1}-${sw.fromC + 1}) <-> (${sw.toR + 1}-${sw.toC + 1})`)
        .join('\n');
    } else {
      text = state.solution.assemblySteps
        .map((st) => `${st.step}. Khay (Hàng ${st.trayR + 1}, Cột ${st.trayC + 1}) -> Ô đích (${st.targetR + 1}-${st.targetC + 1})`)
        .join('\n');
    }
    try {
      await navigator.clipboard.writeText(text);
      const old = els.copyMovesBtn.textContent;
      els.copyMovesBtn.textContent = '✓ Đã chép!';
      setTimeout(() => { els.copyMovesBtn.textContent = old; }, 1400);
    } catch (_) {
      showStatus('Không thể truy cập clipboard từ file cục bộ.', 'warning');
    }
  });

  window.addEventListener('keydown', (e) => {
    if (!isActiveGame() || !state.solution) return;
    if (e.target && ['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName)) return;
    if (e.key === 'ArrowRight') {
      e.preventDefault(); stopAutoPlay();
      if (state.stepIdx < getTotalSteps() - 1) { state.stepIdx++; updateUI(); }
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault(); stopAutoPlay();
      if (state.stepIdx > 0) { state.stepIdx--; updateUI(); }
    } else if (e.key === 'Home') {
      e.preventDefault(); stopAutoPlay();
      state.stepIdx = 0; updateUI();
    }
  });

  if (window.PuzzleHub) {
    window.PuzzleHub.games.game1 = {
      name: '🧩 Jigsaw Shift',
      autoContinuous: false, // Solve once on capture; user presses snapshot for next level
      analyzeFromCanvas: (canvas, opts) => analyzeAndSolve(4, canvas, Boolean(opts && opts.isLive)),
      getHudSnapshot: () => {
        const active = getActiveStep();
        const total = getTotalSteps();
        let headline = 'Chưa có lời giải';
        let subline = 'Bấm Chụp khung hình hoặc dán ảnh Jigsaw Shift';
        if (active) {
          if (state.solution.minSwaps) {
            headline = `Đổi (${active.fromR + 1}-${active.fromC + 1}) ⇄ (${active.toR + 1}-${active.toC + 1})`;
            subline = `Lượt đổi ${state.stepIdx + 1} / ${total}`;
          } else {
            headline = `Khay H${active.trayR + 1}-C${active.trayC + 1} → Ô ${active.targetR + 1}-${active.targetC + 1}`;
            subline = `Bước ${active.step} / ${total} (${state.solution.R}×${state.solution.C})`;
          }
        }
        return {
          title: '🧩 Jigsaw Shift',
          headline,
          subline,
          canvasEl: els.sourceCanvas,
          canStep: total > 0,
          stepText: total > 0 ? `${state.stepIdx + 1}/${total}` : '',
          prevStep: () => { stopAutoPlay(); if (state.stepIdx > 0) { state.stepIdx--; updateUI(); } },
          nextStep: () => { stopAutoPlay(); if (state.stepIdx < total - 1) { state.stepIdx++; updateUI(); } }
        };
      }
    };
  }
})();
