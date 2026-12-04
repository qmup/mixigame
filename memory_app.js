(function () {
  'use strict';

  const ICONS = MemoryVision.ICONS;
  const ICON_IDS = MemoryVision.ICON_IDS;

  const els = {
    dropzone: document.getElementById('memDropzone'),
    fileInput: document.getElementById('memFileInput'),
    gridSelect: document.getElementById('memGridSelect'),
    customDimsWrap: document.getElementById('memCustomDimsWrap'),
    customColsInput: document.getElementById('memCustomCols'),
    customRowsInput: document.getElementById('memCustomRows'),
    autoResetCheck: document.getElementById('memAutoResetCheck'),
    showThumbsCheck: document.getElementById('memShowThumbsCheck'),
    newGameBtn: document.getElementById('memNewGameBtn'),
    quickLiveBtn: document.getElementById('memQuickLiveBtn'),
    quickPipBtn: document.getElementById('memQuickPipBtn'),
    statusBanner: document.getElementById('memStatusBanner'),
    workspace: document.getElementById('memWorkspace'),
    sourceCanvas: document.getElementById('memSourceCanvas'),
    boardCanvas: document.getElementById('memBoardCanvas'),
    diagBadge: document.getElementById('memDiagBadge'),
    solveBadge: document.getElementById('memSolveBadge'),
    bestCallout: document.getElementById('memBestCallout'),
    statsStrip: document.getElementById('memStatsStrip'),
    pairsSection: document.getElementById('memPairsSection'),
    pairsList: document.getElementById('memPairsList'),
    paletteBar: document.getElementById('memPaletteBar'),
    brushMatchedCheck: document.getElementById('memBrushMatchedCheck'),
    reanalyzeBtn: document.getElementById('memReanalyzeBtn'),
    clearMemoryBtn: document.getElementById('memClearMemoryBtn')
  };

  const state = {
    img: null,          // HTMLImageElement or HTMLCanvasElement (latest frame)
    imageData: null,
    lastDet: null,
    tracker: new MemorySolver.MemoryTracker(5, 8),
    rec: null,
    brushIcon: 'CLEAR', // ICON_ID | 'CLEAR' | 'TOGGLE_MATCH'
    highlightPairIdx: -1
  };

  function isActiveGame() {
    return window.PuzzleHub && window.PuzzleHub.activeGame === 'game7';
  }

  function showStatus(msg, type = 'info') {
    if (!els.statusBanner) return;
    els.statusBanner.textContent = msg;
    els.statusBanner.className = `status-banner ${type}`;
    els.statusBanner.classList.remove('hidden');
  }

  function roundRectPath(ctx, x, y, w, h, r) {
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') ctx.roundRect(x, y, w, h, r);
    else ctx.rect(x, y, w, h);
  }

  function getSelectedGridOverride() {
    const val = els.gridSelect ? els.gridSelect.value : 'auto';
    if (!val || val === 'auto') return { cols: 0, rows: 0 };
    if (val === 'custom') {
      let c = parseInt(els.customColsInput.value, 10) || 4;
      let r = parseInt(els.customRowsInput.value, 10) || 4;
      c = Math.max(2, Math.min(10, c));
      r = Math.max(2, Math.min(8, r));
      return { cols: c, rows: r };
    }
    const parts = val.split('x');
    if (parts.length === 2) {
      const c = parseInt(parts[0], 10);
      const r = parseInt(parts[1], 10);
      if (c >= 2 && r >= 2) return { cols: c, rows: r };
    }
    return { cols: 0, rows: 0 };
  }

  function cropIconThumb(srcCanvasOrImg, rect) {
    if (!srcCanvasOrImg || !rect) return null;
    try {
      const thumb = document.createElement('canvas');
      thumb.width = 56;
      thumb.height = 56;
      const tctx = thumb.getContext('2d');
      // Crop inner 74% of the card (avoiding card border & gap)
      const padX = rect.w * 0.13;
      const padY = rect.h * 0.13;
      const sw = Math.max(8, rect.w - padX * 2);
      const sh = Math.max(8, rect.h - padY * 2);
      tctx.drawImage(srcCanvasOrImg, rect.x + padX, rect.y + padY, sw, sh, 0, 0, 56, 56);
      return thumb;
    } catch (_) {
      return null;
    }
  }

  // --- Image Loading & Live Analysis ---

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
        analyzeFrame(null, false);
      };
      img.onerror = () => showStatus('Không thể đọc ảnh này.', 'error');
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  }

  function analyzeFrame(srcCanvas = null, isLive = false) {
    if (!state.img && !srcCanvas) return false;
    let workCanvas = srcCanvas;
    let w, h, ctx;

    if (srcCanvas) {
      state.img = srcCanvas;
      w = srcCanvas.width;
      h = srcCanvas.height;
      ctx = srcCanvas.getContext('2d');
      state.imageData = ctx.getImageData(0, 0, w, h);
    } else {
      const maxDim = 1280;
      const scale = Math.min(1, maxDim / Math.max(state.img.width, state.img.height));
      w = Math.max(1, Math.round(state.img.width * scale));
      h = Math.max(1, Math.round(state.img.height * scale));
      workCanvas = document.createElement('canvas');
      workCanvas.width = w;
      workCanvas.height = h;
      ctx = workCanvas.getContext('2d');
      ctx.drawImage(state.img, 0, 0, w, h);
      state.imageData = ctx.getImageData(0, 0, w, h);
    }

    const override = getSelectedGridOverride();
    const det = MemoryVision.analyzeMemoryImage(state.imageData, {
      cols: override.cols,
      rows: override.rows
    });

    if (!det.ok) {
      if (!isLive) {
        els.dropzone.classList.add('compact');
        els.workspace.classList.remove('hidden');
        state.lastDet = null;
        showStatus(det.error || 'Không nhận diện được bàn lật thẻ.', 'error');
        drawSourceCanvas();
        drawBoardCanvas();
      }
      return false;
    }

    state.lastDet = det;
    const autoReset = els.autoResetCheck ? els.autoResetCheck.checked : true;
    const upd = state.tracker.updateFromDetection(det, {
      autoReset,
      captureThumb: (r, c, rect) => cropIconThumb(workCanvas, rect)
    });

    state.rec = upd.recommendation;
    state.highlightPairIdx = -1;

    els.dropzone.classList.add('compact');
    els.workspace.classList.remove('hidden');

    if (upd.resetTriggered && upd.resetReason) {
      showStatus(`🔄 ${upd.resetReason} — Trí nhớ đã được làm mới tự động!`, 'info');
    } else if (!isLive) {
      const st = state.rec.stats;
      showStatus(
        `Đã quét bàn ${det.cols}×${det.rows} (${det.autoDims ? 'tự nhận diện' : 'cố định'}): ` +
        `${st.matchedPairs}/${st.totalPairs} cặp đã ghép · đã nhớ ${st.knownUnmatchedCards} thẻ · ` +
        `${st.readyPairCount} cặp sẵn sàng ghép!`,
        st.readyPairCount > 0 || state.rec.status === 'active_match' ? 'success' : 'info'
      );
    }

    renderAll();
    return true;
  }

  function resetMemoryBoard(silent = false) {
    const override = getSelectedGridOverride();
    const cols = override.cols || (state.lastDet ? state.lastDet.cols : state.tracker.cols);
    const rows = override.rows || (state.lastDet ? state.lastDet.rows : state.tracker.rows);
    state.tracker.reset(rows, cols);
    state.rec = state.tracker.computeRecommendation();
    state.highlightPairIdx = -1;
    els.workspace.classList.remove('hidden');
    if (!silent) {
      showStatus(`🔄 Đã xóa trí nhớ — sẵn sàng chơi ván mới (${cols}×${rows})!`, 'info');
    }
    renderAll();
  }

  // --- UI Rendering ---

  function renderAll() {
    const t = state.tracker;
    const rec = state.rec || t.computeRecommendation();
    state.rec = rec;
    const st = rec.stats;

    els.diagBadge.textContent = `Bàn ${t.cols}×${t.rows} (${st.totalCards} thẻ)`;
    els.solveBadge.textContent = `${st.matchedPairs}/${st.totalPairs} cặp · Nhớ ${st.knownUnmatchedCards} · Sẵn sàng ${st.readyPairCount}`;
    els.solveBadge.className = 'badge' + (st.readyPairCount > 0 || rec.status === 'active_match' || rec.status === 'victory' ? ' success' : '');
    els.solveBadge.classList.remove('hidden');

    // Callout banner
    const calloutCls =
      rec.status === 'active_match' ? 'move-callout mem-urgent' :
      (rec.status === 'ready_pair' || rec.status === 'last_pair' || rec.status === 'victory') ? 'move-callout done' :
      'move-callout';
    els.bestCallout.className = calloutCls;
    els.bestCallout.innerHTML = `
      <span class="mem-callout-main">${rec.headline}</span>
      <span class="mem-callout-sub">${rec.subline}</span>
    `;
    els.bestCallout.classList.remove('hidden');

    // Compact live stats strip
    if (els.statsStrip) {
      els.statsStrip.innerHTML = `
        <div class="mem-stat-box"><span class="mem-stat-val text-green">${st.matchedPairs}/${st.totalPairs}</span><span class="mem-stat-lbl">Đã ghép</span></div>
        <div class="mem-stat-box"><span class="mem-stat-val text-gold">${st.readyPairCount}</span><span class="mem-stat-lbl">Cặp sẵn sàng</span></div>
        <div class="mem-stat-box"><span class="mem-stat-val text-cyan">${st.knownUnmatchedCards}</span><span class="mem-stat-lbl">Thẻ đã nhớ</span></div>
        <div class="mem-stat-box"><span class="mem-stat-val text-muted">${st.unseenCards}</span><span class="mem-stat-lbl">Chưa lật (?)</span></div>
      `;
    }

    renderPairsList(rec);
    renderPalette();
    drawSourceCanvas();
    drawBoardCanvas();

    if (window.PuzzleHub && window.PuzzleHub.notifyHudUpdate) {
      window.PuzzleHub.notifyHudUpdate();
    }
  }

  function renderPairsList(rec) {
    if (!els.pairsList || !els.pairsSection) return;
    els.pairsList.innerHTML = '';

    const hasItems = rec.readyPairs.length > 0 || rec.singletons.length > 0 || Boolean(rec.lastPair);
    if (!hasItems) {
      els.pairsSection.classList.add('hidden');
      return;
    }
    els.pairsSection.classList.remove('hidden');

    if (rec.lastPair && rec.readyPairs.length === 0) {
      const [a, b] = rec.lastPair;
      const card = document.createElement('div');
      card.className = 'mem-pair-card mem-pair-ready';
      card.innerHTML = `
        <span class="mem-pair-badge">🏆</span>
        <span class="mem-pair-name">Cặp cuối cùng</span>
        <span class="mem-pair-coords">${MemorySolver.formatCoord(a.r, a.c)} ↔ ${MemorySolver.formatCoord(b.r, b.c)}</span>
      `;
      els.pairsList.appendChild(card);
    }

    rec.readyPairs.forEach((p, idx) => {
      const card = document.createElement('div');
      card.className = 'mem-pair-card mem-pair-ready' + (state.highlightPairIdx === idx ? ' active' : '');
      card.innerHTML = `
        <span class="mem-pair-badge">#${p.pairIndex}</span>
        <span class="mem-pair-emoji">${p.meta.emoji}</span>
        <span class="mem-pair-name">${p.meta.name}</span>
        <span class="mem-pair-coords">${MemorySolver.formatCoord(p.a.r, p.a.c)} ↔ ${MemorySolver.formatCoord(p.b.r, p.b.c)}</span>
      `;
      card.addEventListener('click', () => {
        state.highlightPairIdx = state.highlightPairIdx === idx ? -1 : idx;
        renderPairsList(state.rec);
        drawSourceCanvas();
        drawBoardCanvas();
      });
      els.pairsList.appendChild(card);
    });

    if (rec.singletons.length > 0) {
      const sep = document.createElement('div');
      sep.className = 'mem-singletons-wrap';
      const title = document.createElement('div');
      title.className = 'mem-singletons-title';
      title.textContent = `Thẻ lẻ đã nhớ (${rec.singletons.length}):`;
      sep.appendChild(title);

      const chips = document.createElement('div');
      chips.className = 'mem-singleton-chips';
      for (const s of rec.singletons) {
        const pill = document.createElement('span');
        pill.className = 'mem-singleton-pill';
        pill.style.borderColor = s.meta.color;
        pill.textContent = `${s.meta.emoji} ${MemorySolver.formatCoord(s.cell.r, s.cell.c)}`;
        pill.title = `${s.meta.name} tại ${MemorySolver.formatCoord(s.cell.r, s.cell.c)}`;
        chips.appendChild(pill);
      }
      sep.appendChild(chips);
      els.pairsList.appendChild(sep);
    }
  }

  function renderPalette() {
    if (!els.paletteBar) return;
    els.paletteBar.innerHTML = '';

    const specialBtns = [
      { id: 'CLEAR', label: '❓ Xóa ô' },
      { id: 'TOGGLE_MATCH', label: '✅ Đổi đã ghép' }
    ];
    for (const sp of specialBtns) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'color-chip' + (state.brushIcon === sp.id ? ' selected' : '');
      btn.textContent = sp.label;
      btn.addEventListener('click', () => {
        state.brushIcon = sp.id;
        renderPalette();
      });
      els.paletteBar.appendChild(btn);
    }

    for (const id of ICON_IDS) {
      const meta = ICONS[id];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'color-chip' + (state.brushIcon === id ? ' selected' : '');
      btn.innerHTML = `<span>${meta.emoji}</span><span>${meta.name}</span>`;
      btn.addEventListener('click', () => {
        state.brushIcon = id;
        renderPalette();
      });
      els.paletteBar.appendChild(btn);
    }
  }

  // --- Canvas Drawing Helpers ---

  function drawBeam(ctx, x1, y1, x2, y2, color, lineWidth = 4) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidth;
    ctx.lineCap = 'round';
    ctx.setLineDash([8, 6]);
    ctx.shadowColor = color;
    ctx.shadowBlur = 10;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.restore();
  }

  function drawSourceCanvas() {
    if (!els.sourceCanvas) return;
    const canvas = els.sourceCanvas;
    if (!state.img || !state.imageData) {
      canvas.width = 640;
      canvas.height = 420;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#071929';
      ctx.fillRect(0, 0, 640, 420);
      ctx.fillStyle = '#7dd3fc';
      ctx.font = '600 18px -apple-system, BlinkMacSystemFont, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Bật Live Capture hoặc dán ảnh bàn Lật Thẻ để bắt đầu', 320, 210);
      return;
    }

    const w = state.imageData.width;
    const h = state.imageData.height;
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(state.img, 0, 0, w, h);

    if (!state.lastDet || !state.lastDet.ok) return;
    const { x0, y0, bw, bh, cw, ch } = state.lastDet.box;
    const t = state.tracker;
    const rec = state.rec;
    const showThumbs = !els.showThumbsCheck || els.showThumbsCheck.checked;

    // Outer board frame
    ctx.strokeStyle = 'rgba(34, 211, 238, 0.55)';
    ctx.lineWidth = 2;
    ctx.strokeRect(x0, y0, bw, bh);

    // Draw remembered ghost icons directly onto face-down cards on the live screenshot!
    for (let r = 0; r < t.rows; r++) {
      for (let c = 0; c < t.cols; c++) {
        const cell = t.cells[r][c];
        const rx = x0 + c * cw;
        const ry = y0 + r * ch;

        if (!cell.matched && cell.iconId && cell.liveState === 'back') {
          const meta = t.getMeta(cell.iconId);
          ctx.save();
          ctx.fillStyle = 'rgba(7, 25, 42, 0.80)';
          roundRectPath(ctx, rx + 5, ry + 5, cw - 10, ch - 10, 8);
          ctx.fill();
          ctx.strokeStyle = meta.color;
          ctx.lineWidth = 2.5;
          ctx.stroke();

          if (showThumbs && cell.thumb) {
            const side = Math.min(cw, ch) * 0.62;
            ctx.globalAlpha = 0.92;
            ctx.drawImage(cell.thumb, rx + (cw - side) / 2, ry + (ch - side) / 2 - 4, side, side);
            ctx.globalAlpha = 1;
          } else {
            ctx.font = `${Math.round(Math.min(cw, ch) * 0.44)}px "Segoe UI Emoji", "Apple Color Emoji", sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(meta.emoji, rx + cw * 0.5, ry + ch * 0.47);
          }

          // Mini remembered badge
          ctx.fillStyle = 'rgba(6, 20, 34, 0.86)';
          const bh2 = Math.max(15, Math.round(ch * 0.16));
          ctx.fillRect(rx + 6, ry + ch - bh2 - 5, cw - 12, bh2);
          ctx.fillStyle = '#e0f2fe';
          ctx.font = `700 ${Math.max(10, Math.round(bh2 * 0.68))}px -apple-system, BlinkMacSystemFont, sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(meta.name, rx + cw * 0.5, ry + ch - bh2 / 2 - 5);
          ctx.restore();
        }
      }
    }

    // Highlight recommendation on source canvas
    if (rec) {
      if (rec.status === 'active_match' && rec.activeCell && rec.urgentTarget) {
        const a = rec.activeCell, b = rec.urgentTarget;
        drawBeam(ctx, x0 + (a.c + 0.5) * cw, y0 + (a.r + 0.5) * ch, x0 + (b.c + 0.5) * cw, y0 + (b.r + 0.5) * ch, '#f43f5e', 5);
        ctx.strokeStyle = '#22c55e';
        ctx.lineWidth = 6;
        roundRectPath(ctx, x0 + b.c * cw + 3, y0 + b.r * ch + 3, cw - 6, ch - 6, 10);
        ctx.stroke();
      } else if (rec.readyPairs.length > 0) {
        const p = rec.readyPairs[state.highlightPairIdx >= 0 ? state.highlightPairIdx : 0] || rec.readyPairs[0];
        drawBeam(ctx, x0 + (p.a.c + 0.5) * cw, y0 + (p.a.r + 0.5) * ch, x0 + (p.b.c + 0.5) * cw, y0 + (p.b.r + 0.5) * ch, '#fbbf24', 5);
        for (const pt of [p.a, p.b]) {
          ctx.strokeStyle = '#fbbf24';
          ctx.lineWidth = 5;
          roundRectPath(ctx, x0 + pt.c * cw + 3, y0 + pt.r * ch + 3, cw - 6, ch - 6, 10);
          ctx.stroke();
        }
      } else if (rec.probeCell) {
        const pr = rec.probeCell;
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 5;
        roundRectPath(ctx, x0 + pr.c * cw + 3, y0 + pr.r * ch + 3, cw - 6, ch - 6, 10);
        ctx.stroke();
      }
    }

    // Coordinate axis labels along top and left edges
    const fs = Math.max(12, Math.round(Math.min(cw, ch) * 0.18));
    ctx.font = `800 ${fs}px -apple-system, BlinkMacSystemFont, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let c = 0; c < t.cols; c++) {
      const cx = x0 + (c + 0.5) * cw;
      const cy = Math.max(fs * 0.7, y0 + fs * 0.65);
      ctx.fillStyle = 'rgba(6, 20, 34, 0.85)';
      roundRectPath(ctx, cx - fs * 0.9, cy - fs * 0.65, fs * 1.8, fs * 1.3, 4);
      ctx.fill();
      ctx.fillStyle = '#7dd3fc';
      ctx.fillText(`C${c + 1}`, cx, cy);
    }
    for (let r = 0; r < t.rows; r++) {
      const cx = Math.max(fs * 0.95, x0 + fs * 0.95);
      const cy = y0 + (r + 0.5) * ch;
      ctx.fillStyle = 'rgba(6, 20, 34, 0.85)';
      roundRectPath(ctx, cx - fs * 0.9, cy - fs * 0.65, fs * 1.8, fs * 1.3, 4);
      ctx.fill();
      ctx.fillStyle = '#7dd3fc';
      ctx.fillText(`H${r + 1}`, cx, cy);
    }
  }

  function getBoardMetrics() {
    const t = state.tracker;
    const cols = t.cols;
    const rows = t.rows;
    const padL = 34;
    const padT = 28;
    const padR = 12;
    const padB = 12;
    const gap = cols >= 8 ? 6 : 8;
    const cardW = cols >= 8 ? 78 : (cols >= 6 ? 92 : 112);
    const cardH = Math.round(cardW * 1.18);
    const width = padL + padR + cols * cardW + (cols - 1) * gap;
    const height = padT + padB + rows * cardH + (rows - 1) * gap;
    return { cols, rows, padL, padT, gap, cardW, cardH, width, height };
  }

  function drawBoardCanvas() {
    if (!els.boardCanvas) return;
    const m = getBoardMetrics();
    const canvas = els.boardCanvas;
    canvas.width = m.width;
    canvas.height = m.height;
    const ctx = canvas.getContext('2d');
    const t = state.tracker;
    const rec = state.rec || t.computeRecommendation();
    const showThumbs = !els.showThumbsCheck || els.showThumbsCheck.checked;

    // Background
    ctx.fillStyle = '#071724';
    ctx.fillRect(0, 0, m.width, m.height);

    // Axis labels C1..CC and H1..HR
    ctx.fillStyle = '#7dd3fc';
    ctx.font = '800 13px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let c = 0; c < m.cols; c++) {
      const cx = m.padL + c * (m.cardW + m.gap) + m.cardW * 0.5;
      ctx.fillText(`C${c + 1}`, cx, m.padT * 0.52);
    }
    for (let r = 0; r < m.rows; r++) {
      const cy = m.padT + r * (m.cardH + m.gap) + m.cardH * 0.5;
      ctx.fillText(`H${r + 1}`, m.padL * 0.48, cy);
    }

    // Build quick lookup maps for pair badges & highlights
    const readyPairMap = new Map();
    const pairPalette = ['#fbbf24', '#22c55e', '#38bdf8', '#f472b6', '#c084fc', '#fb923c'];
    rec.readyPairs.forEach((p, idx) => {
      const col = pairPalette[idx % pairPalette.length];
      readyPairMap.set(`${p.a.r},${p.a.c}`, { pair: p, idx, color: col });
      readyPairMap.set(`${p.b.r},${p.b.c}`, { pair: p, idx, color: col });
    });

    const activePairIdx = state.highlightPairIdx >= 0 && state.highlightPairIdx < rec.readyPairs.length
      ? state.highlightPairIdx
      : 0;

    // Draw every card slot
    for (let r = 0; r < m.rows; r++) {
      for (let c = 0; c < m.cols; c++) {
        const cell = t.cells[r][c];
        const x = m.padL + c * (m.cardW + m.gap);
        const y = m.padT + r * (m.cardH + m.gap);
        const key = `${r},${c}`;
        const pairInfo = readyPairMap.get(key);
        const isUrgent = rec.urgentTarget && rec.urgentTarget.r === r && rec.urgentTarget.c === c;
        const isActive = rec.activeCell && rec.activeCell.r === r && rec.activeCell.c === c;
        const isProbe = rec.probeCell && rec.probeCell.r === r && rec.probeCell.c === c && rec.status !== 'ready_pair' && rec.status !== 'active_match';
        const isLastPair = rec.lastPair && ((rec.lastPair[0].r === r && rec.lastPair[0].c === c) || (rec.lastPair[1].r === r && rec.lastPair[1].c === c));

        // Card fill & border by state
        let bg = '#0c2137';
        let border = 'rgba(125, 211, 252, 0.22)';
        let lineW = 1.5;

        if (cell.matched) {
          bg = '#0b3438';
          border = 'rgba(45, 212, 191, 0.35)';
        } else if (isUrgent) {
          bg = '#14432a';
          border = '#22c55e';
          lineW = 4;
        } else if (isActive) {
          bg = '#2d1c44';
          border = '#f43f5e';
          lineW = 3.5;
        } else if (cell.liveState === 'mismatch') {
          bg = '#3e1f38';
          border = '#fb7185';
          lineW = 2.5;
        } else if (pairInfo) {
          bg = pairInfo.idx === activePairIdx ? '#1d3321' : '#112a3a';
          border = pairInfo.color;
          lineW = pairInfo.idx === activePairIdx ? 3.5 : 2.5;
        } else if (isLastPair) {
          bg = '#1f3722';
          border = '#fbbf24';
          lineW = 3.5;
        } else if (isProbe) {
          bg = '#0f2f49';
          border = '#38bdf8';
          lineW = 3;
        } else if (cell.iconId) {
          bg = '#132f48';
          border = 'rgba(56, 189, 248, 0.65)';
          lineW = 2;
        }

        ctx.save();
        roundRectPath(ctx, x, y, m.cardW, m.cardH, 9);
        ctx.fillStyle = bg;
        ctx.fill();
        ctx.strokeStyle = border;
        ctx.lineWidth = lineW;
        ctx.stroke();

        // Draw icon or ?
        if (cell.iconId) {
          const meta = t.getMeta(cell.iconId);
          ctx.globalAlpha = cell.matched ? 0.42 : 1.0;

          if (showThumbs && cell.thumb) {
            const side = Math.min(m.cardW, m.cardH) * 0.60;
            const tx = x + (m.cardW - side) * 0.5;
            const ty = y + (m.cardH - side) * 0.38;
            ctx.save();
            roundRectPath(ctx, tx, ty, side, side, 7);
            ctx.clip();
            ctx.drawImage(cell.thumb, tx, ty, side, side);
            ctx.restore();
          } else {
            ctx.font = `${Math.round(m.cardW * 0.44)}px "Segoe UI Emoji", "Apple Color Emoji", sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(meta.emoji, x + m.cardW * 0.5, y + m.cardH * 0.45);
          }

          // Short name at bottom of card
          ctx.fillStyle = cell.matched ? '#99f6e4' : '#f0f9ff';
          ctx.font = `700 ${Math.max(10, Math.round(m.cardW * 0.135))}px -apple-system, BlinkMacSystemFont, sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(meta.name, x + m.cardW * 0.5, y + m.cardH - 12);
          ctx.globalAlpha = 1.0;

          // Matched check mark
          if (cell.matched) {
            ctx.fillStyle = '#2dd4bf';
            ctx.font = '800 12px -apple-system, BlinkMacSystemFont, sans-serif';
            ctx.textAlign = 'right';
            ctx.textBaseline = 'top';
            ctx.fillText('✓', x + m.cardW - 6, y + 5);
          }
        } else {
          // Unseen card
          ctx.fillStyle = isProbe ? '#7dd3fc' : 'rgba(148, 163, 184, 0.38)';
          ctx.font = `800 ${Math.round(m.cardW * 0.32)}px -apple-system, BlinkMacSystemFont, sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('?', x + m.cardW * 0.5, y + m.cardH * 0.48);
        }

        // Corner Action Pill Badges!
        if (isUrgent) {
          drawCornerPill(ctx, x + m.cardW * 0.5, y + 11, 'BẤM!', '#22c55e', '#052e16');
        } else if (isActive) {
          drawCornerPill(ctx, x + m.cardW * 0.5, y + 11, 'ĐANG MỞ', '#f43f5e', '#ffffff');
        } else if (pairInfo) {
          drawCornerPill(ctx, x + 16, y + 11, `#${pairInfo.pair.pairIndex}`, pairInfo.color, '#071923');
        } else if (isLastPair) {
          drawCornerPill(ctx, x + m.cardW * 0.5, y + 11, 'CUỐI', '#fbbf24', '#071923');
        } else if (isProbe) {
          drawCornerPill(ctx, x + m.cardW * 0.5, y + 11, 'LẬT ?', '#38bdf8', '#071923');
        } else if (!cell.matched && cell.iconId && cell.liveState === 'mismatch') {
          drawCornerPill(ctx, x + m.cardW * 0.5, y + 11, 'ĐÃ NHỚ', '#fb7185', '#ffffff');
        }

        ctx.restore();
      }
    }

    // Draw connecting beam for top priority action on top of cards!
    const centerOf = (pt) => ({
      x: m.padL + pt.c * (m.cardW + m.gap) + m.cardW * 0.5,
      y: m.padT + pt.r * (m.cardH + m.gap) + m.cardH * 0.5
    });

    if (rec.status === 'active_match' && rec.activeCell && rec.urgentTarget) {
      const p1 = centerOf(rec.activeCell), p2 = centerOf(rec.urgentTarget);
      drawBeam(ctx, p1.x, p1.y, p2.x, p2.y, '#22c55e', 4.5);
    } else if (rec.readyPairs.length > 0) {
      const p = rec.readyPairs[activePairIdx] || rec.readyPairs[0];
      const p1 = centerOf(p.a), p2 = centerOf(p.b);
      drawBeam(ctx, p1.x, p1.y, p2.x, p2.y, '#fbbf24', 4);
    } else if (rec.lastPair) {
      const p1 = centerOf(rec.lastPair[0]), p2 = centerOf(rec.lastPair[1]);
      drawBeam(ctx, p1.x, p1.y, p2.x, p2.y, '#fbbf24', 4);
    }
  }

  function drawCornerPill(ctx, cx, cy, text, bg, fg) {
    ctx.save();
    ctx.font = '800 10px -apple-system, BlinkMacSystemFont, sans-serif';
    const tw = ctx.measureText(text).width;
    const pw = tw + 10;
    const ph = 16;
    roundRectPath(ctx, cx - pw / 2, cy - ph / 2, pw, ph, 5);
    ctx.fillStyle = bg;
    ctx.fill();
    ctx.fillStyle = fg;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, cx, cy + 0.5);
    ctx.restore();
  }

  // --- Interactive Click-to-Edit on Memory Board ---

  if (els.boardCanvas) {
    els.boardCanvas.addEventListener('click', (e) => {
      const m = getBoardMetrics();
      const rect = els.boardCanvas.getBoundingClientRect();
      const x = ((e.clientX - rect.left) / rect.width) * m.width;
      const y = ((e.clientY - rect.top) / rect.height) * m.height;
      const c = Math.floor((x - m.padL) / (m.cardW + m.gap));
      const r = Math.floor((y - m.padT) / (m.cardH + m.gap));
      if (r < 0 || r >= m.rows || c < 0 || c >= m.cols) return;

      const cell = state.tracker.cells[r][c];
      if (state.brushIcon === 'CLEAR') {
        state.tracker.setCellManual(r, c, null, false);
      } else if (state.brushIcon === 'TOGGLE_MATCH') {
        cell.matched = !cell.matched;
        cell.liveState = cell.matched ? 'matched' : 'back';
      } else {
        const asMatched = Boolean(els.brushMatchedCheck && els.brushMatchedCheck.checked);
        state.tracker.setCellManual(r, c, state.brushIcon, asMatched);
      }
      state.rec = state.tracker.computeRecommendation();
      renderAll();
    });
  }

  // --- Event Listeners ---

  if (els.dropzone) {
    els.dropzone.addEventListener('click', () => els.fileInput.click());
    els.dropzone.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); els.fileInput.click(); }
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
  }

  if (els.fileInput) {
    els.fileInput.addEventListener('change', (e) => {
      if (e.target.files && e.target.files[0]) handleFile(e.target.files[0]);
      e.target.value = '';
    });
  }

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

  // Keyboard shortcut: 'R' to reset memory for a new round when game6 is active
  window.addEventListener('keydown', (e) => {
    if (!isActiveGame()) return;
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || e.target.tagName === 'TEXTAREA')) return;
    if (e.key === 'r' || e.key === 'R') {
      resetMemoryBoard();
    }
  });

  if (els.gridSelect) {
    els.gridSelect.addEventListener('change', () => {
      const isCustom = els.gridSelect.value === 'custom';
      if (els.customDimsWrap) els.customDimsWrap.classList.toggle('hidden', !isCustom);
      const ov = getSelectedGridOverride();
      if (ov.cols && ov.rows) {
        state.tracker.reset(ov.rows, ov.cols);
      }
      if (state.img) analyzeFrame(null, false);
      else renderAll();
    });
  }

  [els.customColsInput, els.customRowsInput].forEach((inp) => {
    if (!inp) return;
    inp.addEventListener('change', () => {
      const ov = getSelectedGridOverride();
      if (ov.cols && ov.rows) {
        state.tracker.reset(ov.rows, ov.cols);
        if (state.img) analyzeFrame(null, false);
        else renderAll();
      }
    });
  });

  if (els.showThumbsCheck) {
    els.showThumbsCheck.addEventListener('change', () => {
      drawSourceCanvas();
      drawBoardCanvas();
      if (window.PuzzleHub && window.PuzzleHub.notifyHudUpdate) window.PuzzleHub.notifyHudUpdate();
    });
  }

  if (els.newGameBtn) els.newGameBtn.addEventListener('click', () => resetMemoryBoard());
  if (els.clearMemoryBtn) els.clearMemoryBtn.addEventListener('click', () => resetMemoryBoard());
  if (els.reanalyzeBtn) els.reanalyzeBtn.addEventListener('click', () => analyzeFrame(null, false));

  if (els.quickLiveBtn) {
    els.quickLiveBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (window.LiveCapture && window.LiveCapture.startCapture) window.LiveCapture.startCapture();
    });
  }
  if (els.quickPipBtn) {
    els.quickPipBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (window.LiveCapture && window.LiveCapture.toggleFloatingHud) window.LiveCapture.toggleFloatingHud();
    });
  }

  // Initial palette render
  renderPalette();

  // Register as game7 in PuzzleHub (with fastLive: true for rapid card-flip capture!)
  if (window.PuzzleHub) {
    window.PuzzleHub.games.game7 = {
      name: '🃏 Lật Thẻ',
      autoContinuous: true,
      fastLive: true,
      fastIntervalMs: 160,
      analyzeFromCanvas: (canvas, opts) => analyzeFrame(canvas, Boolean(opts && opts.isLive)),
      getHudSnapshot: () => {
        const rec = state.rec || state.tracker.computeRecommendation();
        return {
          title: `🃏 Lật Thẻ (${state.tracker.cols}×${state.tracker.rows})`,
          headline: rec ? rec.headline : 'Sẵn sàng ghi nhớ thẻ',
          subline: rec ? rec.subline : 'Bật Live Capture và chọn cửa sổ game Lật Thẻ',
          canvasEl: els.boardCanvas,
          canStep: false,
          stepText: '',
          actionLabel: '🔄 Ván mới',
          onAction: () => resetMemoryBoard()
        };
      }
    };
  }
})();
