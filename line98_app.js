(function () {
  'use strict';

  const COLORS = Line98Vision.COLORS;
  const COLOR_KEYS = ['Y', 'P', 'O', 'B', 'G', 'R', 'W', 'C', 'K'];

  const els = {
    dropzone: document.getElementById('l98Dropzone'),
    fileInput: document.getElementById('l98FileInput'),
    previewNextCheck: document.getElementById('l98PreviewNextCheck'),
    statusBanner: document.getElementById('l98StatusBanner'),
    workspace: document.getElementById('l98Workspace'),
    sourceCanvas: document.getElementById('l98SourceCanvas'),
    boardCanvas: document.getElementById('l98BoardCanvas'),
    diagBadge: document.getElementById('l98DiagBadge'),
    solveBadge: document.getElementById('l98SolveBadge'),
    bestCallout: document.getElementById('l98BestCallout'),
    paletteBar: document.getElementById('l98PaletteBar'),
    brushSizeBtn: document.getElementById('l98BrushSizeBtn'),
    solveBtn: document.getElementById('l98SolveBtn'),
    reanalyzeBtn: document.getElementById('l98ReanalyzeBtn'),
    movesSection: document.getElementById('l98MovesSection'),
    movesList: document.getElementById('l98MovesList'),
    applyMoveBtn: document.getElementById('l98ApplyMoveBtn')
  };

  const state = {
    img: null,
    imageData: null,
    vision: null,
    N: 9,
    bigGrid: null,
    smallGrid: null,
    result: null,
    selectedRank: 0, // index into result.moves
    brushColor: 'Y', // color key or 'EMPTY'
    brushIsSmall: false
  };

  function isActiveGame() {
    return window.PuzzleHub && window.PuzzleHub.activeGame === 'game4';
  }

  function showStatus(msg, type = 'info') {
    els.statusBanner.textContent = msg;
    els.statusBanner.className = `status-banner ${type}`;
    els.statusBanner.classList.remove('hidden');
  }

  function cloneGrid(g) {
    return g.map((row) => row.slice());
  }

  function countGrid(g) {
    let n = 0;
    for (const row of g) for (const v of row) if (v) n++;
    return n;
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
        analyzeAndSolve();
      };
      img.onerror = () => showStatus('Không thể đọc ảnh này.', 'error');
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  }

  function analyzeAndSolve(srcCanvas = null, isLive = false) {
    if (!state.img && !srcCanvas) return false;
    let w, h, ctx;
    if (srcCanvas) {
      state.img = srcCanvas;
      w = srcCanvas.width;
      h = srcCanvas.height;
      ctx = srcCanvas.getContext('2d');
      state.imageData = ctx.getImageData(0, 0, w, h);
    } else {
      const maxDim = 1200;
      const scale = Math.min(1, maxDim / Math.max(state.img.width, state.img.height));
      w = Math.max(1, Math.round(state.img.width * scale));
      h = Math.max(1, Math.round(state.img.height * scale));
      const off = document.createElement('canvas');
      off.width = w; off.height = h;
      ctx = off.getContext('2d');
      ctx.drawImage(state.img, 0, 0, w, h);
      state.imageData = ctx.getImageData(0, 0, w, h);
    }

    const det = Line98Vision.analyzeLine98Image(state.imageData, { gridSize: 9 });
    if (isLive && !det.ok) {
      return false;
    }

    state.vision = det;
    state.N = det.gridSize;
    state.bigGrid = cloneGrid(det.bigGrid);
    state.smallGrid = cloneGrid(det.smallGrid);
    state.selectedRank = 0;

    els.dropzone.classList.add('compact');
    els.workspace.classList.remove('hidden');
    els.diagBadge.textContent = `${det.bigCount} bóng lớn · ${det.smallCount} bóng nhỏ (sắp mọc)`;

    renderPalette();

    if (!det.ok) {
      state.result = null;
      els.solveBadge.classList.add('hidden');
      els.bestCallout.classList.add('hidden');
      els.movesSection.classList.add('hidden');
      showStatus(det.warnings[0] || 'Không nhận diện được bàn cờ Line 98.', 'error');
      drawSourceCanvas();
      drawBoardCanvas();
      if (window.PuzzleHub && window.PuzzleHub.notifyHudUpdate) window.PuzzleHub.notifyHudUpdate();
      return false;
    }

    runSolver();
    return Boolean(state.result && state.result.ok);
  }

  // --- AI Solving ---

  function runSolver() {
    if (!state.bigGrid) return;
    els.diagBadge.textContent = `${countGrid(state.bigGrid)} bóng lớn · ${countGrid(state.smallGrid)} bóng nhỏ (sắp mọc)`;

    const res = Line98Solver.findBestMoves(state.bigGrid, state.smallGrid, {
      colors: COLORS,
      topK: 5
    });
    state.result = res;
    state.selectedRank = 0;

    if (!res.ok) {
      els.solveBadge.classList.add('hidden');
      els.bestCallout.classList.add('hidden');
      els.movesSection.classList.add('hidden');
      showStatus(res.error || 'Không tìm được nước đi hợp lệ.', 'error');
      drawSourceCanvas();
      drawBoardCanvas();
      return;
    }

    const best = res.bestMove;
    els.solveBadge.textContent = `Lookahead 2 lượt · ${res.legalCount} nước hợp lệ · ${res.elapsedMs}ms`;
    els.solveBadge.className = 'badge success';
    els.solveBadge.classList.remove('hidden');

    showStatus(
      `Đã phân tích ${res.legalCount} nước đi hợp lệ trong ${res.elapsedMs}ms. Nước đi tối ưu #1 đã được vẽ trực tiếp lên ảnh!`,
      'success'
    );

    els.movesSection.classList.remove('hidden');
    renderMovesList();
    updateSelectionUI();
  }

  function getSelectedMove() {
    if (!state.result || !state.result.moves.length) return null;
    return state.result.moves[state.selectedRank] || state.result.moves[0];
  }

  // --- Palette Editor ---

  function renderPalette() {
    els.paletteBar.innerHTML = '';
    for (const key of COLOR_KEYS) {
      const col = COLORS[key];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'color-chip' + (state.brushColor === key ? ' selected' : '');
      btn.innerHTML = `<span class="swatch" style="background:${col.hex}"></span><span>${col.name}</span>`;
      btn.addEventListener('click', () => {
        state.brushColor = key;
        renderPalette();
      });
      els.paletteBar.appendChild(btn);
    }
    const emptyBtn = document.createElement('button');
    emptyBtn.type = 'button';
    emptyBtn.className = 'color-chip' + (state.brushColor === 'EMPTY' ? ' selected' : '');
    emptyBtn.innerHTML = `<span class="swatch empty-swatch"></span><span>Xóa ô</span>`;
    emptyBtn.addEventListener('click', () => {
      state.brushColor = 'EMPTY';
      renderPalette();
    });
    els.paletteBar.appendChild(emptyBtn);
  }

  // --- Drawing Helpers ---

  function drawPathOverlay(ctx, path, x0, y0, cw, ch, colorHex) {
    if (!path || path.length < 2) return;
    ctx.save();

    // Glowing BFS travel line
    ctx.strokeStyle = '#22d3ee';
    ctx.lineWidth = Math.max(4, Math.round(cw * 0.09));
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.setLineDash([Math.round(cw * 0.14), Math.round(cw * 0.10)]);
    ctx.beginPath();
    path.forEach(([r, c], idx) => {
      const px = x0 + (c + 0.5) * cw;
      const py = y0 + (r + 0.5) * ch;
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.stroke();
    ctx.setLineDash([]);

    // Source ring (amber)
    const [sr, sc] = path[0];
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = Math.max(4, Math.round(cw * 0.08));
    roundRectPath(ctx, x0 + sc * cw + 3, y0 + sr * ch + 3, cw - 6, ch - 6, 8);
    ctx.stroke();

    // Destination ring (emerald) + subtle filled preview circle
    const [dr, dc] = path[path.length - 1];
    ctx.strokeStyle = '#22c55e';
    ctx.lineWidth = Math.max(4, Math.round(cw * 0.08));
    ctx.fillStyle = 'rgba(34, 197, 94, 0.20)';
    roundRectPath(ctx, x0 + dc * cw + 3, y0 + dr * ch + 3, cw - 6, ch - 6, 8);
    ctx.fill();
    ctx.stroke();

    // Arrowhead at destination
    const [pr, pc] = path[path.length - 2];
    const ax = x0 + (dc + 0.5) * cw;
    const ay = y0 + (dr + 0.5) * ch;
    const angle = Math.atan2(dr - pr, dc - pc);
    const headLen = Math.max(12, cw * 0.24);
    ctx.fillStyle = '#22c55e';
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(ax - headLen * Math.cos(angle - Math.PI / 6), ay - headLen * Math.sin(angle - Math.PI / 6));
    ctx.lineTo(ax - headLen * Math.cos(angle + Math.PI / 6), ay - headLen * Math.sin(angle + Math.PI / 6));
    ctx.closePath();
    ctx.fill();

    ctx.restore();
  }

  function drawSourceCanvas() {
    if (!state.img || !state.imageData) return;
    const canvas = els.sourceCanvas;
    const w = state.imageData.width;
    const h = state.imageData.height;
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(state.img, 0, 0, w, h);

    if (!state.vision || !state.vision.box) return;
    const { x0, y0, bw, bh, cw, ch } = state.vision.box;

    // Subtle outer frame confirmation
    ctx.strokeStyle = 'rgba(34, 211, 238, 0.55)';
    ctx.lineWidth = 2;
    ctx.strokeRect(x0, y0, bw, bh);

    // Row & column coordinate ticks along top & left of detected grid
    const fs = Math.max(12, Math.round(cw * 0.20));
    ctx.font = `700 ${fs}px -apple-system, BlinkMacSystemFont, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = 0; i < state.N; i++) {
      ctx.fillStyle = 'rgba(6, 20, 34, 0.78)';
      roundRectPath(ctx, x0 + (i + 0.5) * cw - fs * 0.6, Math.max(2, y0 - fs * 0.7), fs * 1.2, fs * 1.2, 4);
      ctx.fill();
      ctx.fillStyle = '#7dd3fc';
      ctx.fillText(String(i + 1), x0 + (i + 0.5) * cw, Math.max(2, y0 - fs * 0.7) + fs * 0.6);

      ctx.fillStyle = 'rgba(6, 20, 34, 0.78)';
      roundRectPath(ctx, Math.max(2, x0 - fs * 0.7), y0 + (i + 0.5) * ch - fs * 0.6, fs * 1.2, fs * 1.2, 4);
      ctx.fill();
      ctx.fillStyle = '#7dd3fc';
      ctx.fillText(String(i + 1), Math.max(2, x0 - fs * 0.7) + fs * 0.6, y0 + (i + 0.5) * ch);
    }

    // Mark detected small preview balls on source screenshot so it is clear they are upcoming spawns (not movable)
    if (state.smallGrid) {
      ctx.save();
      ctx.setLineDash([4, 3]);
      ctx.lineWidth = Math.max(2, Math.round(cw * 0.03));
      for (let r = 0; r < state.N; r++) {
        for (let c = 0; c < state.N; c++) {
          const sCol = state.smallGrid[r][c];
          if (!sCol || !COLORS[sCol]) continue;
          const cx = x0 + (c + 0.5) * cw;
          const cy = y0 + (r + 0.5) * ch;
          ctx.strokeStyle = COLORS[sCol].hex;
          ctx.beginPath();
          ctx.arc(cx, cy, Math.min(cw, ch) * 0.28, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    const mv = getSelectedMove();
    if (mv) {
      drawPathOverlay(ctx, mv.path, x0, y0, cw, ch, COLORS[mv.color].hex);
    }
  }

  function getBoardMetrics() {
    const N = state.N;
    const size = 560;
    const pad = 28;
    const boardSide = size - pad - 12;
    const cell = boardSide / N;
    return { size, pad, boardSide, cell, N };
  }

  function drawGlossyBall(ctx, cx, cy, r, colInfo, isSmall) {
    if (isSmall) {
      // Dashed preview ring
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = colInfo.hex;
      ctx.globalAlpha = 0.65;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(cx, cy, r * 1.85, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    const isWhite = colInfo.id === 'W';
    const grad = ctx.createRadialGradient(cx - r * 0.32, cy - r * 0.35, r * 0.1, cx, cy, r);
    grad.addColorStop(0, '#ffffff');
    grad.addColorStop(isWhite ? 0.55 : 0.28, colInfo.hex);
    grad.addColorStop(1, isWhite ? '#64748b' : '#091522');

    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = colInfo.hex;
    ctx.lineWidth = isSmall ? 1 : 1.5;
    ctx.stroke();

    if (!isSmall && colInfo.symbol) {
      ctx.fillStyle = isWhite ? 'rgba(30, 41, 59, 0.85)' : 'rgba(255, 255, 255, 0.85)';
      ctx.font = `700 ${Math.round(r * 0.95)}px -apple-system, BlinkMacSystemFont, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(colInfo.symbol, cx, cy + 1);
    }
  }

  function drawBoardCanvas() {
    const m = getBoardMetrics();
    const canvas = els.boardCanvas;
    canvas.width = m.size;
    canvas.height = m.size;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#071929';
    ctx.fillRect(0, 0, m.size, m.size);

    const mv = getSelectedMove();
    const showNext = els.previewNextCheck.checked && mv && mv.nextBigGrid;
    const bigToDraw = showNext ? mv.nextBigGrid : state.bigGrid;
    const smallToDraw = showNext ? (mv.clearedNow >= 5 ? state.smallGrid : null) : state.smallGrid;

    // Axis numbers (1..9)
    ctx.fillStyle = '#7dd3fc';
    ctx.font = '700 13px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = 0; i < m.N; i++) {
      ctx.fillText(String(i + 1), m.pad + (i + 0.5) * m.cell, m.pad / 2);
      ctx.fillText(String(i + 1), m.pad / 2, m.pad + (i + 0.5) * m.cell);
    }

    // 9x9 Checkerboard
    for (let r = 0; r < m.N; r++) {
      for (let c = 0; c < m.N; c++) {
        const x = m.pad + c * m.cell;
        const y = m.pad + r * m.cell;
        ctx.fillStyle = (r + c) % 2 === 0 ? '#183651' : '#0b2138';
        ctx.fillRect(x, y, m.cell, m.cell);
        ctx.strokeStyle = 'rgba(125, 211, 252, 0.14)';
        ctx.lineWidth = 1;
        ctx.strokeRect(x, y, m.cell, m.cell);
      }
    }

    // Outer border
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2.5;
    ctx.strokeRect(m.pad, m.pad, m.boardSide, m.boardSide);

    // Draw path overlay underneath balls when showing current state
    if (!showNext && mv) {
      drawPathOverlay(ctx, mv.path, m.pad, m.pad, m.cell, m.cell, COLORS[mv.color].hex);
    }

    // Draw balls
    if (bigToDraw) {
      for (let r = 0; r < m.N; r++) {
        for (let c = 0; c < m.N; c++) {
          const cx = m.pad + (c + 0.5) * m.cell;
          const cy = m.pad + (r + 0.5) * m.cell;
          const bCol = bigToDraw[r][c];
          const sCol = smallToDraw && smallToDraw[r] ? smallToDraw[r][c] : null;
          if (bCol && COLORS[bCol]) {
            drawGlossyBall(ctx, cx, cy, m.cell * 0.37, COLORS[bCol], false);
          } else if (sCol && COLORS[sCol]) {
            drawGlossyBall(ctx, cx, cy, m.cell * 0.14, COLORS[sCol], true);
          }
        }
      }
    }
  }

  // --- Moves List & Selection ---

  function renderMovesList() {
    els.movesList.innerHTML = '';
    if (!state.result || !state.result.moves.length) return;

    state.result.moves.forEach((mv, idx) => {
      const col = COLORS[mv.color];
      const card = document.createElement('div');
      card.className = 'l98-move-card' + (idx === state.selectedRank ? ' active' : '');
      card.innerHTML = `
        <div class="l98-move-top">
          <span>#${mv.rank}</span>
          <span class="inline-swatch" style="background:${col.hex}"></span>
          <span>${col.name}: (${mv.fromR + 1}, ${mv.fromC + 1}) → (${mv.toR + 1}, ${mv.toC + 1})</span>
          <span class="l98-move-score">Điểm AI: ${mv.score}</span>
        </div>
        <div class="l98-move-reason">${mv.reason}</div>
      `;
      card.addEventListener('click', () => {
        state.selectedRank = idx;
        updateSelectionUI();
      });
      els.movesList.appendChild(card);
    });
  }

  function updateSelectionUI() {
    const mv = getSelectedMove();
    if (mv) {
      const col = COLORS[mv.color];
      els.bestCallout.className = 'move-callout' + (mv.clearedNow >= 5 || mv.autoCleared >= 5 ? ' done' : '');
      els.bestCallout.innerHTML = `
        <span><strong>#${mv.rank} Đề xuất:</strong></span>
        <span><span class="inline-swatch" style="background:${col.hex}"></span> <strong>${col.name}</strong></span>
        <span>Hàng ${mv.fromR + 1}, Cột ${mv.fromC + 1} <strong>→</strong> Hàng ${mv.toR + 1}, Cột ${mv.toC + 1}</span>
        <span style="width:100%;font-size:0.84rem;font-weight:500;opacity:0.9;">${mv.reason}</span>
      `;
      els.bestCallout.classList.remove('hidden');
    }

    const cards = els.movesList.querySelectorAll('.l98-move-card');
    cards.forEach((el, idx) => el.classList.toggle('active', idx === state.selectedRank));

    drawSourceCanvas();
    drawBoardCanvas();
    if (window.PuzzleHub && window.PuzzleHub.notifyHudUpdate) window.PuzzleHub.notifyHudUpdate();
  }

  // --- Interactive Board Cell Edit ---

  els.boardCanvas.addEventListener('click', (e) => {
    if (!state.bigGrid) return;
    if (els.previewNextCheck.checked) return; // don't edit while previewing post-move board
    const m = getBoardMetrics();
    const rect = els.boardCanvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * m.size;
    const y = ((e.clientY - rect.top) / rect.height) * m.size;
    const c = Math.floor((x - m.pad) / m.cell);
    const r = Math.floor((y - m.pad) / m.cell);
    if (r < 0 || r >= m.N || c < 0 || c >= m.N) return;

    if (state.brushColor === 'EMPTY') {
      state.bigGrid[r][c] = null;
      state.smallGrid[r][c] = null;
    } else if (state.brushIsSmall) {
      state.bigGrid[r][c] = null;
      state.smallGrid[r][c] = state.brushColor;
    } else {
      state.bigGrid[r][c] = state.brushColor;
      state.smallGrid[r][c] = null;
    }
    runSolver();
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

  els.previewNextCheck.addEventListener('change', () => drawBoardCanvas());

  els.brushSizeBtn.addEventListener('click', () => {
    state.brushIsSmall = !state.brushIsSmall;
    els.brushSizeBtn.textContent = state.brushIsSmall ? 'Loại: Bóng nhỏ •' : 'Loại: Bóng lớn ●';
    els.brushSizeBtn.classList.toggle('btn-warning-active', state.brushIsSmall);
  });

  els.solveBtn.addEventListener('click', () => runSolver());
  els.reanalyzeBtn.addEventListener('click', () => analyzeAndSolve());

  els.applyMoveBtn.addEventListener('click', () => {
    const mv = getSelectedMove();
    if (!mv || !mv.nextBigGrid) return;
    state.bigGrid = cloneGrid(mv.nextBigGrid);
    // Keep small balls if turn cleared a 5-line (they don't grow on clearing turns); otherwise clear grown previews
    if (mv.clearedNow < 5) {
      state.smallGrid = Array.from({ length: state.N }, () => new Array(state.N).fill(null));
    }
    els.previewNextCheck.checked = false;
    runSolver();
  });

  if (window.PuzzleHub) {
    window.PuzzleHub.games.game4 = {
      name: '🔮 Line 98',
      autoContinuous: true,
      analyzeFromCanvas: (canvas, opts) => analyzeAndSolve(canvas, Boolean(opts && opts.isLive)),
      getHudSnapshot: () => {
        const mv = getSelectedMove();
        let headline = 'Chưa có gợi ý';
        let subline = 'Hãy bật Live Capture hoặc dán ảnh Line 98';
        if (mv) {
          const col = COLORS[mv.color];
          headline = `${col.name}: (${mv.fromR + 1}, ${mv.fromC + 1}) → (${mv.toR + 1}, ${mv.toC + 1})`;
          subline = mv.reason;
        }
        return {
          title: '🔮 Line 98',
          headline,
          subline,
          canvasEl: els.boardCanvas,
          canStep: Boolean(state.result && state.result.moves.length > 1),
          stepText: mv ? `#${mv.rank}/${state.result.moves.length}` : '',
          prevStep: () => {
            if (!state.result || !state.result.moves.length) return;
            state.selectedRank = (state.selectedRank - 1 + state.result.moves.length) % state.result.moves.length;
            updateSelectionUI();
          },
          nextStep: () => {
            if (!state.result || !state.result.moves.length) return;
            state.selectedRank = (state.selectedRank + 1) % state.result.moves.length;
            updateSelectionUI();
          }
        };
      }
    };
  }
})();
