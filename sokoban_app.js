(function () {
  'use strict';

  const TILES = [
    { ch: ' ', label: 'Sàn', color: '#132c42', badge: '·' },
    { ch: '#', label: 'Tường', color: '#475f73', badge: '#' },
    { ch: '$', label: 'Thùng', color: '#f59e0b', badge: '$' },
    { ch: '.', label: 'Đích', color: '#10b981', badge: '○' },
    { ch: '*', label: 'Thùng ở đích', color: '#22c55e', badge: '★' },
    { ch: '@', label: 'Nhân vật', color: '#22d3ee', badge: '☺' },
    { ch: '+', label: 'NV trên đích', color: '#06b6d4', badge: '⊕' }
  ];

  const els = {
    dropzone: document.getElementById('skDropzone'),
    fileInput: document.getElementById('skFileInput'),
    modeSelect: document.getElementById('skModeSelect'),
    gridSelect: document.getElementById('skGridSelect'),
    statusBanner: document.getElementById('skStatusBanner'),
    workspace: document.getElementById('skWorkspace'),
    sourceCanvas: document.getElementById('skSourceCanvas'),
    boardCanvas: document.getElementById('skBoardCanvas'),
    diagBadge: document.getElementById('skDiagBadge'),
    solveBadge: document.getElementById('skSolveBadge'),
    paletteBar: document.getElementById('skPaletteBar'),
    solveBtn: document.getElementById('skSolveBtn'),
    reanalyzeBtn: document.getElementById('skReanalyzeBtn'),
    playbackBar: document.getElementById('skPlaybackBar'),
    firstStepBtn: document.getElementById('skFirstStepBtn'),
    prevStepBtn: document.getElementById('skPrevStepBtn'),
    nextStepBtn: document.getElementById('skNextStepBtn'),
    autoPlayBtn: document.getElementById('skAutoPlayBtn'),
    stepCounter: document.getElementById('skStepCounter'),
    currentMoveCallout: document.getElementById('skCurrentMoveCallout'),
    groupedSection: document.getElementById('skGroupedSection'),
    groupedBar: document.getElementById('skGroupedBar'),
    movesSection: document.getElementById('skMovesSection'),
    movesList: document.getElementById('skMovesList'),
    copyMovesBtn: document.getElementById('skCopyMovesBtn')
  };

  const state = {
    img: null,
    imageData: null,
    vision: null,
    baseGrid: [],
    rows: 0,
    cols: 0,
    mode: 'steps',
    selectedBrush: '.',
    solution: null,
    simStates: [],
    stepIdx: 0,
    autoTimer: null,
    solveGen: 0,
    boardMetrics: null // { padX, padY, cell, R, C }
  };

  function isActiveGame() {
    return window.PuzzleHub && window.PuzzleHub.activeGame === 'game5';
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

  function parseGridOverride() {
    const val = els.gridSelect ? els.gridSelect.value : 'auto';
    if (!val || val === 'auto') return { rows: 0, cols: 0 };
    const parts = val.split('x').map((n) => parseInt(n, 10));
    if (parts.length === 2 && parts[0] > 0 && parts[1] > 0) {
      return { rows: parts[0], cols: parts[1] };
    }
    return { rows: 0, cols: 0 };
  }

  function renderPalette() {
    if (!els.paletteBar) return;
    els.paletteBar.innerHTML = '';
    TILES.forEach((t) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'palette-chip' + (state.selectedBrush === t.ch ? ' selected' : '');
      btn.innerHTML = `<span class="palette-dot" style="background:${t.color};display:inline-flex;align-items:center;justify-content:center;font-size:10px;color:#fff;font-weight:800;">${t.badge}</span><span>${t.label}</span>`;
      btn.addEventListener('click', () => {
        state.selectedBrush = t.ch;
        renderPalette();
      });
      els.paletteBar.appendChild(btn);
    });
  }

  // --- Image Loading & Vision Detection ---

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
        analyzeImageAndSolve(null, false);
      };
      img.onerror = () => showStatus('Không thể đọc ảnh này.', 'error');
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  }

  async function analyzeImageAndSolve(srcCanvas = null, isLive = false) {
    if (!state.img && !srcCanvas) return false;
    stopAutoPlay();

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
      off.width = w;
      off.height = h;
      ctx = off.getContext('2d');
      ctx.drawImage(state.img, 0, 0, w, h);
      state.imageData = ctx.getImageData(0, 0, w, h);
    }

    state.mode = els.modeSelect ? els.modeSelect.value : 'steps';
    const override = parseGridOverride();
    const det = SokobanVision.analyzeSokobanImage(state.imageData, override);

    if (!det.ok) {
      if (!isLive) showStatus(det.error, 'error');
      return false;
    }

    if (isLive && det.warnings.length > 0) {
      return false;
    }

    state.vision = det;
    state.rows = det.rows;
    state.cols = det.cols;
    state.baseGrid = SokobanSolver.cloneGrid(det.grid);
    state.solution = null;
    state.simStates = [SokobanSolver.cloneGrid(det.grid)];
    state.stepIdx = 0;

    els.dropzone.classList.add('compact');
    els.workspace.classList.remove('hidden');
    updateDiagBadge(det.inferredPlayerOnGoal);
    renderPalette();

    if (det.warnings.length > 0) {
      showStatus(`Cần kiểm tra: ${det.warnings[0]}`, 'warning');
      els.playbackBar.classList.add('hidden');
      els.groupedSection.classList.add('hidden');
      els.movesSection.classList.add('hidden');
      els.solveBadge.classList.add('hidden');
      drawSourceCanvas();
      drawBoardCanvas();
      if (window.PuzzleHub && window.PuzzleHub.notifyHudUpdate) window.PuzzleHub.notifyHudUpdate();
      return false;
    }

    return await runSolver(det.inferredPlayerOnGoal);
  }

  function updateDiagBadge(inferredPlayerOnGoal = false) {
    const b = SokobanSolver.parseBoard(state.baseGrid);
    const extra = inferredPlayerOnGoal ? ' · Đích ẩn dưới NV' : '';
    els.diagBadge.textContent = `Lưới ${state.rows}×${state.cols} · ${b.boxes.length} thùng · ${b.goals.length} đích${extra}`;
  }

  // --- Solving ---

  async function runSolver(inferredGoal = false) {
    stopAutoPlay();
    const gen = ++state.solveGen;
    state.mode = els.modeSelect ? els.modeSelect.value : 'steps';

    const check = SokobanSolver.validateGrid(state.baseGrid);
    if (!check.ok) {
      state.solution = null;
      state.simStates = [SokobanSolver.cloneGrid(state.baseGrid)];
      state.stepIdx = 0;
      showStatus(check.error, 'warning');
      els.playbackBar.classList.add('hidden');
      els.groupedSection.classList.add('hidden');
      els.movesSection.classList.add('hidden');
      els.solveBadge.classList.add('hidden');
      drawSourceCanvas();
      drawBoardCanvas();
      if (window.PuzzleHub && window.PuzzleHub.notifyHudUpdate) window.PuzzleHub.notifyHudUpdate();
      return false;
    }

    showStatus('⚡ Đang chạy A* tìm đường đẩy thùng tối ưu nhất...', 'info');
    drawSourceCanvas();
    drawBoardCanvas();

    const sol = await SokobanSolver.solveSokobanAsync(state.baseGrid, { mode: state.mode });
    if (gen !== state.solveGen) return false;

    if (!sol.solved) {
      state.solution = null;
      state.simStates = [SokobanSolver.cloneGrid(state.baseGrid)];
      state.stepIdx = 0;
      showStatus(sol.error, 'error');
      els.playbackBar.classList.add('hidden');
      els.groupedSection.classList.add('hidden');
      els.movesSection.classList.add('hidden');
      els.solveBadge.classList.add('hidden');
      drawSourceCanvas();
      drawBoardCanvas();
      if (window.PuzzleHub && window.PuzzleHub.notifyHudUpdate) window.PuzzleHub.notifyHudUpdate();
      return false;
    }

    state.solution = sol;
    state.simStates = SokobanSolver.simulateStates(state.baseGrid, sol.moves);
    state.stepIdx = 0;

    const modeLabel = sol.mode === 'pushes'
      ? (sol.fallbackUsed ? 'Ít đẩy nhất (tự động tối ưu màn lớn)' : 'Ít lần đẩy nhất')
      : 'Ít bước nhất';
    const goalHint = inferredGoal ? ' (đã tự phát hiện 1 đích ẩn ngay dưới vị trí nhân vật)' : '';

    if (sol.totalSteps === 0) {
      showStatus('🎉 Tất cả thùng đã nằm đúng vị trí đích rồi!', 'success');
    } else {
      showStatus(
        `Đã tìm ra lời giải tối ưu: ${sol.totalSteps} bước (${sol.totalPushes} lần đẩy · ${sol.groupedMoves.length} cụm phím) trong ${sol.elapsedMs}ms${goalHint}.`,
        'success'
      );
    }

    els.solveBadge.textContent = `${sol.totalSteps} bước · ${sol.totalPushes} lần đẩy · ${modeLabel}`;
    els.solveBadge.className = 'badge success';
    els.solveBadge.classList.remove('hidden');

    els.playbackBar.classList.remove('hidden');
    els.groupedSection.classList.toggle('hidden', sol.groupedMoves.length === 0);
    els.movesSection.classList.toggle('hidden', sol.moves.length === 0);

    renderGroupedStrip();
    renderMovesList();
    updatePlaybackUI();
    return true;
  }

  // --- Drawing: Source Image with Grid & Current Move Arrow ---

  function drawSourceCanvas() {
    if (!state.img || !state.vision) return;
    const canvas = els.sourceCanvas;
    const ctx = canvas.getContext('2d');
    const w = state.imageData.width;
    const h = state.imageData.height;
    canvas.width = w;
    canvas.height = h;
    ctx.drawImage(state.img, 0, 0, w, h);

    const { x0, y0, cw, ch } = state.vision.box;
    const R = state.rows;
    const C = state.cols;

    // Subtle detected grid lines
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.28)';
    ctx.lineWidth = 1.5;
    for (let r = 0; r <= R; r++) {
      ctx.beginPath();
      ctx.moveTo(x0, y0 + r * ch);
      ctx.lineTo(x0 + C * cw, y0 + r * ch);
      ctx.stroke();
    }
    for (let c = 0; c <= C; c++) {
      ctx.beginPath();
      ctx.moveTo(x0 + c * cw, y0);
      ctx.lineTo(x0 + c * cw, y0 + R * ch);
      ctx.stroke();
    }

    // Highlight inferred hidden goal under player (+)
    for (let r = 0; r < R; r++) {
      for (let c = 0; c < C; c++) {
        if (state.baseGrid[r][c] === '+') {
          const cx = x0 + (c + 0.5) * cw;
          const cy = y0 + (r + 0.5) * ch;
          ctx.save();
          ctx.strokeStyle = '#34d399';
          ctx.lineWidth = 3;
          ctx.setLineDash([6, 4]);
          ctx.beginPath();
          ctx.arc(cx, cy, Math.min(cw, ch) * 0.43, 0, Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = 'rgba(6, 78, 59, 0.92)';
          const tw = Math.max(54, cw * 0.72);
          roundRectPath(ctx, cx - tw / 2, y0 + r * ch + 4, tw, 18, 6);
          ctx.fill();
          ctx.fillStyle = '#a7f3d0';
          ctx.font = '700 11px -apple-system, BlinkMacSystemFont, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('ĐÍCH ẨN', cx, y0 + r * ch + 13);
          ctx.restore();
        }
      }
    }

    // Draw current move arrow on original screenshot if stepping through solution
    if (state.solution && state.solution.moves.length > 0 && state.stepIdx < state.solution.moves.length) {
      const m = state.solution.moves[state.stepIdx];
      const fx = x0 + (m.fromC + 0.5) * cw;
      const fy = y0 + (m.fromR + 0.5) * ch;
      const tx = x0 + ((m.isPush ? m.boxToC : m.toC) + 0.5) * cw;
      const ty = y0 + ((m.isPush ? m.boxToR : m.toR) + 0.5) * ch;
      drawGlowArrow(ctx, fx, fy, tx, ty, m.isPush ? '#fbbf24' : '#38bdf8', Math.max(4, Math.min(cw, ch) * 0.08));
    }
  }

  function drawGlowArrow(ctx, x1, y1, x2, y2, color, lineW) {
    const angle = Math.atan2(y2 - y1, x2 - x1);
    const headLen = Math.max(12, lineW * 2.8);
    ctx.save();
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = lineW;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.shadowColor = color;
    ctx.shadowBlur = 12;

    const ex = x2 - Math.cos(angle) * (headLen * 0.55);
    const ey = y2 - Math.sin(angle) * (headLen * 0.55);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(ex, ey);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(x2, y2);
    ctx.lineTo(x2 - headLen * Math.cos(angle - Math.PI / 6), y2 - headLen * Math.sin(angle - Math.PI / 6));
    ctx.lineTo(x2 - headLen * Math.cos(angle + Math.PI / 6), y2 - headLen * Math.sin(angle + Math.PI / 6));
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  // --- Drawing: Digital Neon Sokoban Board ---

  function drawBoardCanvas() {
    const grid = state.simStates[state.stepIdx] || state.baseGrid;
    if (!grid || grid.length === 0) return;

    const R = grid.length;
    const C = grid[0].length;
    const canvas = els.boardCanvas;
    const ctx = canvas.getContext('2d');

    const padX = 34;
    const padY = 34;
    const targetBoard = 500;
    const cell = Math.max(36, Math.min(72, Math.floor(targetBoard / Math.max(R, C))));
    const W = padX * 2 + C * cell;
    const H = padY * 2 + R * cell;

    canvas.width = W;
    canvas.height = H;
    state.boardMetrics = { padX, padY, cell, R, C };

    // Deep navy background
    ctx.fillStyle = '#071422';
    ctx.fillRect(0, 0, W, H);

    // Coordinate labels (1-based)
    ctx.fillStyle = '#6487a3';
    ctx.font = '700 12px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let c = 0; c < C; c++) {
      ctx.fillText(String(c + 1), padX + (c + 0.5) * cell, padY * 0.5);
    }
    for (let r = 0; r < R; r++) {
      ctx.fillText(String(r + 1), padX * 0.5, padY + (r + 0.5) * cell);
    }

    // 1. Draw floor tiles & walls
    for (let r = 0; r < R; r++) {
      for (let c = 0; c < C; c++) {
        const x = padX + c * cell;
        const y = padY + r * cell;
        const ch = grid[r][c];

        if (ch === '#') {
          drawBrickTile(ctx, x, y, cell);
        } else {
          ctx.fillStyle = (r + c) % 2 === 0 ? '#0d2236' : '#112a40';
          ctx.fillRect(x, y, cell, cell);
          ctx.strokeStyle = 'rgba(125, 211, 252, 0.08)';
          ctx.lineWidth = 1;
          ctx.strokeRect(x + 0.5, y + 0.5, cell - 1, cell - 1);
        }

        // Goal ring on '.', '*', '+'
        if (ch === '.' || ch === '*' || ch === '+') {
          drawGoalTile(ctx, x, y, cell, ch === '+');
        }
      }
    }

    // 2. Preview upcoming run trajectory (all consecutive steps of same direction/type)
    const activeMove = (state.solution && state.stepIdx < state.solution.moves.length)
      ? state.solution.moves[state.stepIdx]
      : null;

    if (activeMove) {
      const grp = findGroupForStep(state.stepIdx + 1);
      if (grp && grp.count > 1) {
        ctx.save();
        const startIdx = state.stepIdx;
        const endIdx = grp.endStep - 1;
        const mEnd = state.solution.moves[endIdx];
        const rx1 = padX + (activeMove.fromC + 0.5) * cell;
        const ry1 = padY + (activeMove.fromR + 0.5) * cell;
        const rx2 = padX + ((mEnd.isPush ? mEnd.boxToC : mEnd.toC) + 0.5) * cell;
        const ry2 = padY + ((mEnd.isPush ? mEnd.boxToR : mEnd.toR) + 0.5) * cell;

        ctx.strokeStyle = activeMove.isPush ? 'rgba(251, 191, 36, 0.45)' : 'rgba(56, 189, 248, 0.35)';
        ctx.lineWidth = Math.max(4, cell * 0.12);
        ctx.setLineDash([6, 6]);
        ctx.beginPath();
        ctx.moveTo(rx1, ry1);
        ctx.lineTo(rx2, ry2);
        ctx.stroke();
        ctx.setLineDash([]);

        // Target cell soft highlight at end of run
        const endR = mEnd.isPush ? mEnd.boxToR : mEnd.toR;
        const endC = mEnd.isPush ? mEnd.boxToC : mEnd.toC;
        ctx.strokeStyle = activeMove.isPush ? '#fbbf24' : '#38bdf8';
        ctx.lineWidth = 2;
        roundRectPath(ctx, padX + endC * cell + 3, padY + endR * cell + 3, cell - 6, cell - 6, 8);
        ctx.stroke();
        ctx.restore();
      }
    }

    // 3. Draw boxes & player on top
    for (let r = 0; r < R; r++) {
      for (let c = 0; c < C; c++) {
        const x = padX + c * cell;
        const y = padY + r * cell;
        const ch = grid[r][c];
        if (ch === '$') {
          const isBeingPushed = Boolean(activeMove && activeMove.isPush && activeMove.boxFromR === r && activeMove.boxFromC === c);
          drawBoxTile(ctx, x, y, cell, false, isBeingPushed);
        } else if (ch === '*') {
          const isBeingPushed = Boolean(activeMove && activeMove.isPush && activeMove.boxFromR === r && activeMove.boxFromC === c);
          drawBoxTile(ctx, x, y, cell, true, isBeingPushed);
        } else if (ch === '@' || ch === '+') {
          drawPlayerTile(ctx, x, y, cell, ch === '+');
        }
      }
    }

    // 4. Draw sharp active-step arrow on top
    if (activeMove) {
      const fx = padX + (activeMove.fromC + 0.5) * cell;
      const fy = padY + (activeMove.fromR + 0.5) * cell;
      const tx = padX + ((activeMove.isPush ? activeMove.boxToC : activeMove.toC) + 0.5) * cell;
      const ty = padY + ((activeMove.isPush ? activeMove.boxToR : activeMove.toR) + 0.5) * cell;
      drawGlowArrow(ctx, fx, fy, tx, ty, activeMove.isPush ? '#fbbf24' : '#38bdf8', Math.max(4, cell * 0.085));
    }

    // Outer frame border
    ctx.strokeStyle = 'rgba(125, 211, 252, 0.35)';
    ctx.lineWidth = 2;
    ctx.strokeRect(padX, padY, C * cell, R * cell);
  }

  function drawBrickTile(ctx, x, y, s) {
    const grad = ctx.createLinearGradient(x, y, x, y + s);
    grad.addColorStop(0, '#4f687c');
    grad.addColorStop(1, '#33485a');
    ctx.fillStyle = grad;
    roundRectPath(ctx, x + 1, y + 1, s - 2, s - 2, Math.max(3, s * 0.08));
    ctx.fill();

    ctx.strokeStyle = 'rgba(12, 26, 39, 0.65)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(x + 2, y + s * 0.52);
    ctx.lineTo(x + s - 2, y + s * 0.52);
    ctx.moveTo(x + s * 0.5, y + 2);
    ctx.lineTo(x + s * 0.5, y + s * 0.52);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(203, 224, 240, 0.18)';
    ctx.lineWidth = 1;
    roundRectPath(ctx, x + 1.5, y + 1.5, s - 3, s - 3, Math.max(3, s * 0.08));
    ctx.stroke();
  }

  function drawGoalTile(ctx, x, y, s, underPlayer) {
    const cx = x + s / 2;
    const cy = y + s / 2;
    ctx.save();
    ctx.strokeStyle = underPlayer ? '#34d399' : 'rgba(52, 211, 153, 0.72)';
    ctx.lineWidth = underPlayer ? 2.2 : 1.5;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.arc(cx, cy, s * (underPlayer ? 0.42 : 0.34), 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = 'rgba(16, 185, 129, 0.34)';
    ctx.beginPath();
    ctx.arc(cx, cy, s * 0.24, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#34d399';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  }

  function drawBoxTile(ctx, x, y, s, onGoal, highlight) {
    const m = s * 0.11;
    const bx = x + m;
    const by = y + m;
    const bs = s - m * 2;
    const r = Math.max(5, s * 0.12);

    ctx.save();
    if (onGoal || highlight) {
      ctx.shadowColor = onGoal ? '#22c55e' : '#fbbf24';
      ctx.shadowBlur = highlight ? 16 : 12;
    }

    const grad = ctx.createLinearGradient(bx, by, bx, by + bs);
    if (onGoal) {
      grad.addColorStop(0, '#34d399');
      grad.addColorStop(1, '#059669');
    } else {
      grad.addColorStop(0, '#fbbf24');
      grad.addColorStop(1, '#d97706');
    }

    ctx.fillStyle = grad;
    roundRectPath(ctx, bx, by, bs, bs, r);
    ctx.fill();

    // Diagonal crate lines
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(bx + 4, by + 4);
    ctx.lineTo(bx + bs - 4, by + bs - 4);
    ctx.moveTo(bx + bs - 4, by + 4);
    ctx.lineTo(bx + 4, by + bs - 4);
    ctx.stroke();

    // Outer border
    ctx.strokeStyle = highlight ? '#ffffff' : (onGoal ? '#a7f3d0' : '#fef08a');
    ctx.lineWidth = highlight ? 2.6 : 1.8;
    roundRectPath(ctx, bx, by, bs, bs, r);
    ctx.stroke();

    // Center white pin
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(x + s / 2, y + s / 2, Math.max(3.5, s * 0.085), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawPlayerTile(ctx, x, y, s, onGoal) {
    const cx = x + s / 2;
    const cy = y + s / 2;
    const rad = s * 0.34;

    ctx.save();
    ctx.shadowColor = '#22d3ee';
    ctx.shadowBlur = 14;
    const grad = ctx.createRadialGradient(cx - rad * 0.25, cy - rad * 0.3, rad * 0.15, cx, cy, rad);
    grad.addColorStop(0, '#e0f2fe');
    grad.addColorStop(0.45, '#38bdf8');
    grad.addColorStop(1, '#0284c7');

    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, rad, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = onGoal ? '#6ee7b7' : '#bae6fd';
    ctx.lineWidth = 2.2;
    ctx.stroke();
    ctx.restore();

    // Cute robot visor
    const vw = rad * 0.92;
    const vh = rad * 0.44;
    ctx.fillStyle = '#082f49';
    roundRectPath(ctx, cx - vw / 2, cy + rad * 0.05, vw, vh, vh * 0.45);
    ctx.fill();
    ctx.fillStyle = '#7dd3fc';
    ctx.beginPath();
    ctx.arc(cx - vw * 0.22, cy + rad * 0.05 + vh / 2, Math.max(2, rad * 0.11), 0, Math.PI * 2);
    ctx.arc(cx + vw * 0.22, cy + rad * 0.05 + vh / 2, Math.max(2, rad * 0.11), 0, Math.PI * 2);
    ctx.fill();
  }

  // --- Grouped Pill Strip & Step List ---

  function findGroupForStep(step1Based) {
    if (!state.solution || !state.solution.groupedMoves) return null;
    for (const g of state.solution.groupedMoves) {
      if (step1Based >= g.startStep && step1Based <= g.endStep) return g;
    }
    return null;
  }

  function renderGroupedStrip() {
    if (!els.groupedBar) return;
    els.groupedBar.innerHTML = '';
    if (!state.solution || !state.solution.groupedMoves.length) return;

    state.solution.groupedMoves.forEach((g) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sk-group-pill ' + (g.isPush ? 'is-push' : 'is-walk');
      btn.dataset.start = g.startStep;
      btn.dataset.end = g.endStep;
      btn.title = `${g.isPush ? 'Đẩy thùng' : 'Đi'} ${g.dirText} ${g.count} ô (Bước ${g.startStep}–${g.endStep})`;
      btn.innerHTML = g.isPush
        ? `<span class="sk-g-arrow">${g.arrow}</span><span>ĐẨY ×${g.count}</span>`
        : `<span class="sk-g-arrow">${g.arrow}</span><span>×${g.count}</span>`;
      btn.addEventListener('click', () => {
        stopAutoPlay();
        state.stepIdx = g.startStep - 1;
        updatePlaybackUI();
      });
      els.groupedBar.appendChild(btn);
    });
  }

  function renderMovesList() {
    els.movesList.innerHTML = '';
    if (!state.solution) return;

    state.solution.moves.forEach((m, idx) => {
      const item = document.createElement('div');
      item.className = 'move-item' + (m.isPush ? ' sk-move-push' : '');
      item.dataset.idx = idx;
      const action = m.isPush ? `ĐẨY ${m.dirText}` : `Đi ${m.dirText}`;
      const coord = m.isPush
        ? `Thùng (${m.boxFromR + 1},${m.boxFromC + 1})→(${m.boxToR + 1},${m.boxToC + 1})`
        : `(${m.toR + 1},${m.toC + 1})`;
      item.innerHTML = `
        <span class="move-idx">${m.step}.</span>
        <span class="move-arrow">${m.arrow} ${action}</span>
        <span class="move-color-label">${coord}</span>
      `;
      item.addEventListener('click', () => {
        stopAutoPlay();
        state.stepIdx = idx;
        updatePlaybackUI();
      });
      els.movesList.appendChild(item);
    });
  }

  function updatePlaybackUI() {
    const total = state.solution ? state.solution.totalSteps : 0;
    els.stepCounter.textContent = `Bước ${state.stepIdx} / ${total}`;
    els.firstStepBtn.disabled = state.stepIdx === 0;
    els.prevStepBtn.disabled = state.stepIdx === 0;
    els.nextStepBtn.disabled = state.stepIdx >= total;

    if (!state.solution || total === 0) {
      els.currentMoveCallout.textContent = '🎉 Hoàn thành — Tất cả thùng đã vào đích!';
    } else if (state.stepIdx < total) {
      const m = state.solution.moves[state.stepIdx];
      const g = findGroupForStep(m.step);
      const runTag = g && g.count > 1 ? ` (Cụm ${g.arrow}${g.isPush ? ' ĐẨY ' : ' '}×${g.count})` : '';
      if (m.isPush) {
        els.currentMoveCallout.innerHTML = `Bước <strong>${m.step}</strong>: <strong style="color:#fbbf24;">${m.arrow} ĐẨY THÙNG ${m.dirText}</strong>${runTag} · Thùng (${m.boxFromR + 1},${m.boxFromC + 1}) → (${m.boxToR + 1},${m.boxToC + 1})`;
      } else {
        els.currentMoveCallout.innerHTML = `Bước <strong>${m.step}</strong>: <strong style="color:#38bdf8;">${m.arrow} Đi ${m.dirText}</strong>${runTag} → Ô (${m.toR + 1},${m.toC + 1})`;
      }
    } else {
      els.currentMoveCallout.innerHTML = `🎉 <strong>Hoàn thành sau ${total} bước (${state.solution.totalPushes} lần đẩy)!</strong>`;
    }

    // Highlight active group pill
    if (els.groupedBar) {
      const curStep1 = state.stepIdx + 1;
      const pills = els.groupedBar.querySelectorAll('.sk-group-pill');
      pills.forEach((pill) => {
        const s = parseInt(pill.dataset.start, 10);
        const e = parseInt(pill.dataset.end, 10);
        pill.classList.toggle('active', state.stepIdx < total && curStep1 >= s && curStep1 <= e);
        pill.classList.toggle('passed', state.stepIdx >= e);
      });
    }

    // Highlight active step row
    const rows = els.movesList.querySelectorAll('.move-item');
    rows.forEach((el, idx) => {
      el.classList.toggle('active', idx === state.stepIdx);
      el.classList.toggle('passed', idx < state.stepIdx);
      if (idx === state.stepIdx) {
        el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
    });

    drawSourceCanvas();
    drawBoardCanvas();
    if (window.PuzzleHub && window.PuzzleHub.notifyHudUpdate) {
      window.PuzzleHub.notifyHudUpdate();
    }
  }

  // --- Interactive Tile Editing on Board Canvas ---

  if (els.boardCanvas) {
    els.boardCanvas.addEventListener('click', (e) => {
      if (!state.boardMetrics || !state.baseGrid.length) return;
      const rect = els.boardCanvas.getBoundingClientRect();
      const sx = (e.clientX - rect.left) * (els.boardCanvas.width / rect.width);
      const sy = (e.clientY - rect.top) * (els.boardCanvas.height / rect.height);
      const { padX, padY, cell, R, C } = state.boardMetrics;
      const c = Math.floor((sx - padX) / cell);
      const r = Math.floor((sy - padY) / cell);
      if (r < 0 || r >= R || c < 0 || c >= C) return;

      stopAutoPlay();
      const brush = state.selectedBrush;

      // Ensure unique player when placing '@' or '+'
      if (brush === '@' || brush === '+') {
        for (let rr = 0; rr < R; rr++) {
          for (let cc = 0; cc < C; cc++) {
            if (state.baseGrid[rr][cc] === '@') state.baseGrid[rr][cc] = ' ';
            else if (state.baseGrid[rr][cc] === '+') state.baseGrid[rr][cc] = '.';
          }
        }
      }

      state.baseGrid[r][c] = brush;
      state.solution = null;
      state.simStates = [SokobanSolver.cloneGrid(state.baseGrid)];
      state.stepIdx = 0;
      updateDiagBadge(false);
      els.playbackBar.classList.add('hidden');
      els.groupedSection.classList.add('hidden');
      els.movesSection.classList.add('hidden');
      els.solveBadge.classList.add('hidden');
      showStatus('Đã sửa bản đồ. Bấm "⚡ Tìm đường ngắn nhất" để giải lại.', 'info');
      drawSourceCanvas();
      drawBoardCanvas();
      if (window.PuzzleHub && window.PuzzleHub.notifyHudUpdate) window.PuzzleHub.notifyHudUpdate();
    });
  }

  // --- Event Listeners ---

  els.dropzone.addEventListener('click', () => els.fileInput.click());
  els.dropzone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); els.fileInput.click(); }
  });
  els.fileInput.addEventListener('change', (e) => {
    if (e.target.files && e.target.files[0]) handleFile(e.target.files[0]);
    e.target.value = '';
  });
  els.dropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    els.dropzone.classList.add('dragover');
  });
  els.dropzone.addEventListener('dragleave', () => els.dropzone.classList.remove('dragover'));
  els.dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    els.dropzone.classList.remove('dragover');
    if (e.dataTransfer.files && e.dataTransfer.files[0]) handleFile(e.dataTransfer.files[0]);
  });

  window.addEventListener('paste', (e) => {
    if (!isActiveGame()) return;
    const items = e.clipboardData && e.clipboardData.items;
    if (!items) return;
    for (const item of items) {
      if (item.type.startsWith('image/')) {
        handleFile(item.getAsFile());
        break;
      }
    }
  });

  els.modeSelect.addEventListener('change', () => {
    if (state.baseGrid.length) runSolver(false);
  });

  els.gridSelect.addEventListener('change', () => {
    if (state.img) analyzeImageAndSolve(null, false);
  });

  els.solveBtn.addEventListener('click', () => {
    if (state.baseGrid.length) runSolver(false);
  });

  els.reanalyzeBtn.addEventListener('click', () => {
    if (state.img) analyzeImageAndSolve(null, false);
  });

  els.firstStepBtn.addEventListener('click', () => {
    stopAutoPlay();
    state.stepIdx = 0;
    updatePlaybackUI();
  });

  els.prevStepBtn.addEventListener('click', () => {
    stopAutoPlay();
    if (state.stepIdx > 0) {
      state.stepIdx--;
      updatePlaybackUI();
    }
  });

  els.nextStepBtn.addEventListener('click', () => {
    stopAutoPlay();
    if (state.solution && state.stepIdx < state.solution.totalSteps) {
      state.stepIdx++;
      updatePlaybackUI();
    }
  });

  els.autoPlayBtn.addEventListener('click', () => {
    if (!state.solution) return;
    if (state.autoTimer) {
      stopAutoPlay();
      return;
    }
    if (state.stepIdx >= state.solution.totalSteps) {
      state.stepIdx = 0;
      updatePlaybackUI();
    }
    els.autoPlayBtn.textContent = '⏸ Dừng';
    state.autoTimer = setInterval(() => {
      if (state.stepIdx < state.solution.totalSteps) {
        state.stepIdx++;
        updatePlaybackUI();
      } else {
        stopAutoPlay();
      }
    }, 340);
  });

  els.copyMovesBtn.addEventListener('click', async () => {
    if (!state.solution) return;
    const groupedLine = state.solution.groupedMoves
      .map((g) => `${g.arrow}${g.isPush ? ' ĐẨY ' : ''}${g.count}`)
      .join('  ');
    const detailLines = state.solution.moves.map((m) => {
      const act = m.isPush ? `ĐẨY ${m.dirText}` : `Đi ${m.dirText}`;
      return `${m.step}. ${m.arrow} ${act}`;
    });
    const text = `Đẩy Thùng — Tối ưu ${state.solution.totalSteps} bước (${state.solution.totalPushes} lần đẩy)\n` +
      `Chuỗi phím gộp: ${groupedLine}\n` +
      `Ký hiệu LURD: ${state.solution.lurd}\n\n` +
      detailLines.join('\n');
    try {
      await navigator.clipboard.writeText(text);
      const orig = els.copyMovesBtn.textContent;
      els.copyMovesBtn.textContent = '✓ Đã sao chép!';
      setTimeout(() => { els.copyMovesBtn.textContent = orig; }, 1600);
    } catch (_) {}
  });

  window.addEventListener('keydown', (e) => {
    if (!isActiveGame() || !state.solution) return;
    if (['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement.tagName)) return;
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      stopAutoPlay();
      if (state.stepIdx < state.solution.totalSteps) { state.stepIdx++; updatePlaybackUI(); }
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      stopAutoPlay();
      if (state.stepIdx > 0) { state.stepIdx--; updatePlaybackUI(); }
    } else if (e.key === 'Home') {
      e.preventDefault();
      stopAutoPlay();
      state.stepIdx = 0;
      updatePlaybackUI();
    }
  });

  // --- Register with PuzzleHub for Live Capture & Always-On-Top PiP HUD ---

  if (window.PuzzleHub && window.PuzzleHub.games) {
    window.PuzzleHub.games.game5 = {
      name: 'Đẩy Thùng',
      autoContinuous: true,
      analyzeFromCanvas: (canvas, opts) => analyzeImageAndSolve(canvas, Boolean(opts && opts.isLive)),
      getHudSnapshot: () => {
        if (!state.solution) {
          return {
            title: '📦 Đẩy Thùng',
            headline: 'Chưa có màn chơi',
            subline: 'Bật Live Capture hoặc dán ảnh Đẩy Thùng',
            canStep: false,
            stepText: '',
            canvasEl: els.boardCanvas
          };
        }
        const total = state.solution.totalSteps;
        if (state.stepIdx >= total) {
          return {
            title: '📦 Đẩy Thùng',
            headline: '🎉 Hoàn thành!',
            subline: `Tổng ${total} bước · ${state.solution.totalPushes} lần đẩy`,
            canStep: total > 0,
            stepText: `${total}/${total}`,
            prevStep: () => { stopAutoPlay(); if (state.stepIdx > 0) { state.stepIdx--; updatePlaybackUI(); } },
            nextStep: () => {},
            canvasEl: els.boardCanvas
          };
        }
        const m = state.solution.moves[state.stepIdx];
        const g = findGroupForStep(m.step);
        const remInGroup = g ? (g.endStep - m.step + 1) : 1;
        const headline = m.isPush
          ? `${m.arrow} ĐẨY ${m.dirText.toUpperCase()} ×${remInGroup}`
          : `${m.arrow} Đi ${m.dirText} ×${remInGroup}`;
        return {
          title: '📦 Đẩy Thùng',
          headline,
          subline: `Bước ${m.step}/${total} · Tổng ${state.solution.totalPushes} đẩy`,
          canStep: true,
          stepText: `${state.stepIdx}/${total}`,
          prevStep: () => { stopAutoPlay(); if (state.stepIdx > 0) { state.stepIdx--; updatePlaybackUI(); } },
          nextStep: () => { stopAutoPlay(); if (state.stepIdx < total) { state.stepIdx++; updatePlaybackUI(); } },
          canvasEl: els.boardCanvas
        };
      }
    };
  }

  renderPalette();
})();
