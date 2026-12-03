(function () {
  'use strict';

  const els = {
    dropzone: document.getElementById('ubDropzone'),
    fileInput: document.getElementById('ubFileInput'),
    gridSizeSelect: document.getElementById('ubGridSizeSelect'),
    countModeSelect: document.getElementById('ubCountModeSelect'),
    statusBanner: document.getElementById('ubStatusBanner'),
    workspace: document.getElementById('ubWorkspace'),
    sourceCanvas: document.getElementById('ubSourceCanvas'),
    boardCanvas: document.getElementById('ubBoardCanvas'),
    diagBadge: document.getElementById('ubDiagBadge'),
    solveBadge: document.getElementById('ubSolveBadge'),
    solveBtn: document.getElementById('ubSolveBtn'),
    editModeBtn: document.getElementById('ubEditModeBtn'),
    reanalyzeBtn: document.getElementById('ubReanalyzeBtn'),
    editHint: document.getElementById('ubEditHint'),
    playbackBar: document.getElementById('ubPlaybackBar'),
    firstStepBtn: document.getElementById('ubFirstStepBtn'),
    prevStepBtn: document.getElementById('ubPrevStepBtn'),
    nextStepBtn: document.getElementById('ubNextStepBtn'),
    autoPlayBtn: document.getElementById('ubAutoPlayBtn'),
    stepCounter: document.getElementById('ubStepCounter'),
    currentMoveCallout: document.getElementById('ubCurrentMoveCallout'),
    movesSection: document.getElementById('ubMovesSection'),
    movesList: document.getElementById('ubMovesList'),
    copyMovesBtn: document.getElementById('ubCopyMovesBtn')
  };

  const state = {
    img: null,
    imageData: null,
    vision: null,
    gridSize: 6,
    countMode: 'slide',
    baseBlocks: [],
    solution: null,
    simStates: [],
    stepIdx: 0,
    editMode: false,
    dragStart: null,
    dragCur: null,
    autoTimer: null
  };

  function isActiveGame() {
    return window.PuzzleHub && window.PuzzleHub.activeGame === 'game3';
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

  function relabelBlocks() {
    state.baseBlocks.sort((a, b) => {
      if (a.isTarget !== b.isTarget) return a.isTarget ? -1 : 1;
      if (a.r !== b.r) return a.r - b.r;
      return a.c - b.c;
    });
    let num = 1;
    state.baseBlocks.forEach((b, idx) => {
      b.id = idx;
      b.label = b.isTarget ? 'T' : String(num++);
    });
  }

  // --- Image Loading & Detection ---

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
        analyzeImageAndSolve();
      };
      img.onerror = () => showStatus('Không thể đọc ảnh này.', 'error');
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  }

  function analyzeImageAndSolve(srcCanvas = null, isLive = false) {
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
      off.width = w; off.height = h;
      ctx = off.getContext('2d');
      ctx.drawImage(state.img, 0, 0, w, h);
      state.imageData = ctx.getImageData(0, 0, w, h);
    }

    state.gridSize = parseInt(els.gridSizeSelect.value, 10) || 6;
    state.countMode = els.countModeSelect.value || 'slide';

    const det = UnblockVision.analyzeUnblockImage(state.imageData, { gridSize: state.gridSize });
    if (isLive && (!det.ok || det.warnings.length > 0)) {
      return false;
    }

    state.vision = det;
    state.baseBlocks = det.blocks.map((b) => ({ ...b }));
    state.solution = null;
    state.simStates = [state.baseBlocks.map((b) => ({ ...b }))];
    state.stepIdx = 0;

    els.dropzone.classList.add('compact');
    els.workspace.classList.remove('hidden');
    els.diagBadge.textContent = `${state.baseBlocks.length} khối · Lưới ${state.gridSize}×${state.gridSize}`;

    if (det.warnings.length > 0) {
      showStatus(`Cần kiểm tra: ${det.warnings[0]}`, 'warning');
      els.playbackBar.classList.add('hidden');
      els.movesSection.classList.add('hidden');
      els.solveBadge.classList.add('hidden');
      drawSourceCanvas();
      drawBoardCanvas();
      if (window.PuzzleHub && window.PuzzleHub.notifyHudUpdate) window.PuzzleHub.notifyHudUpdate();
      return false;
    }

    runSolver();
    return Boolean(state.solution && state.solution.solved);
  }

  // --- Solving ---

  function runSolver() {
    stopAutoPlay();
    state.countMode = els.countModeSelect.value || 'slide';
    relabelBlocks();

    const res = UnblockSolver.solve(state.baseBlocks, {
      gridSize: state.gridSize,
      countMode: state.countMode
    });

    if (!res.solved) {
      state.solution = null;
      state.simStates = [state.baseBlocks.map((b) => ({ ...b }))];
      state.stepIdx = 0;
      els.playbackBar.classList.add('hidden');
      els.movesSection.classList.add('hidden');
      els.solveBadge.classList.add('hidden');
      showStatus(res.error || 'Không tìm được lời giải.', 'error');
      drawSourceCanvas();
      drawBoardCanvas();
      return;
    }

    state.solution = res;
    state.simStates = UnblockSolver.simulateStates(state.baseBlocks, res.moves);
    state.stepIdx = 0;

    const unit = state.countMode === 'slide' ? 'bước' : 'ô';
    els.solveBadge.textContent = `Tối ưu tuyệt đối · ${res.moves.length} ${unit} · ${res.elapsedMs}ms`;
    els.solveBadge.className = 'badge success';
    els.solveBadge.classList.remove('hidden');

    showStatus(
      `Tìm thấy lời giải ngắn nhất: ${res.moves.length} ${unit} (BFS duyệt ${res.visited.toLocaleString()} trạng thái trong ${res.elapsedMs}ms). Dùng phím ← / → để đi từng bước!`,
      'success'
    );

    els.playbackBar.classList.remove('hidden');
    els.movesSection.classList.remove('hidden');
    renderMovesList();
    updateUI();
  }

  function getActiveMove() {
    if (!state.solution || !state.solution.moves.length) return null;
    if (state.stepIdx < state.solution.moves.length) {
      return state.solution.moves[state.stepIdx];
    }
    return null;
  }

  // --- Drawing Annotated Source Screenshot ---

  function drawSourceCanvas() {
    if (!state.img || !state.imageData) return;
    const canvas = els.sourceCanvas;
    const w = state.imageData.width;
    const h = state.imageData.height;
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(state.img, 0, 0, w, h);

    if (!state.vision || !state.vision.frame) return;
    const { gx0, gy0, cw, ch } = state.vision.frame;
    const activeMove = getActiveMove();

    for (let i = 0; i < state.baseBlocks.length; i++) {
      const b = state.baseBlocks[i];
      const bx = gx0 + b.c * cw;
      const by = gy0 + b.r * ch;
      const bw = (b.orient === 'H' ? b.length : 1) * cw;
      const bh = (b.orient === 'V' ? b.length : 1) * ch;
      const isActive = activeMove && activeMove.blockIdx === i;

      if (isActive) {
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = Math.max(4, Math.round(w / 160));
        roundRectPath(ctx, bx + 3, by + 3, bw - 6, bh - 6, 10);
        ctx.stroke();
      }

      // Badge centered on block
      const label = b.label;
      const fontSize = Math.max(18, Math.round(Math.min(cw, ch) * 0.34));
      ctx.font = `800 ${fontSize}px -apple-system, BlinkMacSystemFont, sans-serif`;
      const tw = ctx.measureText(label).width;
      const padX = Math.round(fontSize * 0.45);
      const pillW = Math.max(fontSize + 10, tw + padX * 2);
      const pillH = fontSize + 10;
      const px = Math.round(bx + bw / 2 - pillW / 2);
      const py = Math.round(by + bh / 2 - pillH / 2);

      ctx.fillStyle = isActive ? '#f59e0b' : (b.isTarget ? '#ef4444' : 'rgba(6, 20, 34, 0.85)');
      roundRectPath(ctx, px, py, pillW, pillH, 8);
      ctx.fill();
      ctx.strokeStyle = isActive ? '#ffffff' : b.hex;
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.fillStyle = isActive ? '#06141d' : '#ffffff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, px + pillW / 2, py + pillH / 2 + 1);
    }
  }

  // --- Drawing Interactive Neon Matrix Board ---

  function getBoardMetrics() {
    const N = state.gridSize;
    const size = 560;
    const pad = 24;
    const exitW = 54;
    const boardSide = size - pad * 2 - exitW;
    const cell = boardSide / N;
    return { width: size, height: pad * 2 + boardSide, pad, exitW, boardSide, cell, N };
  }

  function drawBoardCanvas() {
    const m = getBoardMetrics();
    const canvas = els.boardCanvas;
    canvas.width = m.width;
    canvas.height = m.height;
    const ctx = canvas.getContext('2d');

    // Deep matrix background
    ctx.fillStyle = '#061121';
    ctx.fillRect(0, 0, m.width, m.height);

    const blocks = state.simStates[state.stepIdx] || state.baseBlocks;
    const targetBlock = blocks.find((b) => b.isTarget);
    const exitRow = targetBlock && targetBlock.orient === 'H' ? targetBlock.r : Math.floor((m.N - 1) / 2);

    // Outer neon border
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 3;
    roundRectPath(ctx, m.pad - 4, m.pad - 4, m.boardSide + 8, m.boardSide + 8, 12);
    ctx.stroke();

    // EXIT gate opening on right edge of exitRow
    const exitY = m.pad + exitRow * m.cell;
    ctx.fillStyle = '#061121';
    ctx.fillRect(m.pad + m.boardSide + 1, exitY + 4, 8, m.cell - 8);

    // EXIT glow & text
    ctx.strokeStyle = '#f43f5e';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(m.pad + m.boardSide + 6, exitY + 8);
    ctx.lineTo(m.pad + m.boardSide + m.exitW, exitY + 8);
    ctx.moveTo(m.pad + m.boardSide + 6, exitY + m.cell - 8);
    ctx.lineTo(m.pad + m.boardSide + m.exitW, exitY + m.cell - 8);
    ctx.stroke();

    ctx.fillStyle = '#facc15';
    ctx.font = '800 15px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('EXIT', m.pad + m.boardSide + m.exitW / 2 + 4, exitY + m.cell * 0.38);
    ctx.fillStyle = '#fb7185';
    ctx.font = '800 14px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillText('>>>', m.pad + m.boardSide + m.exitW / 2 + 4, exitY + m.cell * 0.65);

    // Draw empty cell tiles + center dot
    for (let r = 0; r < m.N; r++) {
      for (let c = 0; c < m.N; c++) {
        const x = m.pad + c * m.cell + 4;
        const y = m.pad + r * m.cell + 4;
        const s = m.cell - 8;
        ctx.fillStyle = r === exitRow ? 'rgba(30, 22, 46, 0.8)' : 'rgba(13, 30, 52, 0.72)';
        roundRectPath(ctx, x, y, s, s, 8);
        ctx.fill();

        ctx.fillStyle = r === exitRow ? 'rgba(244, 63, 94, 0.45)' : 'rgba(45, 212, 191, 0.25)';
        ctx.beginPath();
        ctx.arc(x + s / 2, y + s / 2, 3.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    const activeMove = !state.editMode ? getActiveMove() : null;

    // Draw destination ghost outline for active move!
    if (activeMove) {
      const ab = blocks[activeMove.blockIdx];
      const dstR = ab.orient === 'V' ? ab.r + activeMove.delta : ab.r;
      const dstC = ab.orient === 'H' ? ab.c + activeMove.delta : ab.c;
      const gx = m.pad + dstC * m.cell + 5;
      const gy = m.pad + dstR * m.cell + 5;
      const gw = (ab.orient === 'H' ? ab.length : 1) * m.cell - 10;
      const gh = (ab.orient === 'V' ? ab.length : 1) * m.cell - 10;

      ctx.save();
      ctx.setLineDash([7, 5]);
      ctx.strokeStyle = '#22c55e';
      ctx.lineWidth = 3;
      ctx.fillStyle = 'rgba(34, 197, 94, 0.14)';
      roundRectPath(ctx, gx, gy, gw, gh, 10);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // Draw all blocks
    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i];
      const x = m.pad + b.c * m.cell + 5;
      const y = m.pad + b.r * m.cell + 5;
      const bw = (b.orient === 'H' ? b.length : 1) * m.cell - 10;
      const bh = (b.orient === 'V' ? b.length : 1) * m.cell - 10;
      const isActive = activeMove && activeMove.blockIdx === i;

      if (b.isTarget) {
        const grad = ctx.createLinearGradient(x, y, x + bw, y + bh);
        grad.addColorStop(0, '#ff1e56');
        grad.addColorStop(1, '#ff7b00');
        ctx.fillStyle = grad;
        roundRectPath(ctx, x, y, bw, bh, 11);
        ctx.fill();
        ctx.strokeStyle = isActive ? '#fde047' : '#ffb4a2';
        ctx.lineWidth = isActive ? 4 : 2.5;
        ctx.stroke();
      } else {
        ctx.fillStyle = isActive ? 'rgba(245, 158, 11, 0.22)' : 'rgba(17, 36, 58, 0.92)';
        roundRectPath(ctx, x, y, bw, bh, 11);
        ctx.fill();
        ctx.strokeStyle = isActive ? '#f59e0b' : b.hex;
        ctx.lineWidth = isActive ? 3.5 : 2.2;
        ctx.stroke();

        // Subtle inner slide rails matching Unblock Matrix style
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        if (b.orient === 'H') {
          ctx.moveTo(x + 12, y + bh / 2 - 3); ctx.lineTo(x + bw - 12, y + bh / 2 - 3);
          ctx.moveTo(x + 12, y + bh / 2 + 3); ctx.lineTo(x + bw - 12, y + bh / 2 + 3);
        } else {
          ctx.moveTo(x + bw / 2 - 3, y + 12); ctx.lineTo(x + bw / 2 - 3, y + bh - 12);
          ctx.moveTo(x + bw / 2 + 3, y + 12); ctx.lineTo(x + bw / 2 + 3, y + bh - 12);
        }
        ctx.stroke();
      }

      // Label + directional slide indicator if active
      ctx.fillStyle = '#ffffff';
      ctx.font = '800 18px -apple-system, BlinkMacSystemFont, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const txt = isActive
        ? `${b.label} ${activeMove.dirArrow}${activeMove.distance}`
        : (b.isTarget ? 'T ▶' : b.label);
      ctx.fillText(txt, x + bw / 2, y + bh / 2);
    }

    // Draw live drag preview in edit mode
    if (state.editMode && state.dragStart && state.dragCur) {
      const dr = Math.abs(state.dragCur.r - state.dragStart.r);
      const dc = Math.abs(state.dragCur.c - state.dragStart.c);
      const orient = dc >= dr ? 'H' : 'V';
      const r0 = orient === 'H' ? state.dragStart.r : Math.min(state.dragStart.r, state.dragCur.r);
      const c0 = orient === 'V' ? state.dragStart.c : Math.min(state.dragStart.c, state.dragCur.c);
      const len = (orient === 'H' ? dc : dr) + 1;
      if (len >= 2) {
        const px = m.pad + c0 * m.cell + 5;
        const py = m.pad + r0 * m.cell + 5;
        const pw = (orient === 'H' ? len : 1) * m.cell - 10;
        const ph = (orient === 'V' ? len : 1) * m.cell - 10;
        ctx.strokeStyle = '#22d3ee';
        ctx.lineWidth = 3;
        ctx.fillStyle = 'rgba(34, 211, 238, 0.25)';
        roundRectPath(ctx, px, py, pw, ph, 10);
        ctx.fill();
        ctx.stroke();
      }
    }
  }

  // --- Moves List & Playback ---

  function renderMovesList() {
    els.movesList.innerHTML = '';
    if (!state.solution) return;

    state.solution.moves.forEach((mv, idx) => {
      const b = state.baseBlocks[mv.blockIdx];
      const item = document.createElement('div');
      item.className = 'move-item';
      item.innerHTML = `
        <span class="move-idx">#${mv.step}</span>
        <span class="move-arrow">Khối ${mv.blockLabel} ${mv.dirArrow} ${mv.dirText} ${mv.distance} ô</span>
        <span class="move-color-label">
          <span class="inline-swatch" style="background:${b.hex}"></span>
          ${b.orient === 'H' ? 'Ngang' : 'Dọc'}
        </span>
      `;
      item.addEventListener('click', () => { stopAutoPlay(); state.stepIdx = idx; updateUI(); });
      els.movesList.appendChild(item);
    });
  }

  function updateUI() {
    const total = state.solution ? state.solution.moves.length : 0;
    els.stepCounter.textContent = `Bước ${Math.min(state.stepIdx, total)} / ${total}`;
    els.firstStepBtn.disabled = state.stepIdx === 0;
    els.prevStepBtn.disabled = state.stepIdx === 0;
    els.nextStepBtn.disabled = state.stepIdx >= total;

    const mv = getActiveMove();
    if (mv) {
      const b = state.baseBlocks[mv.blockIdx];
      els.currentMoveCallout.className = 'move-callout';
      els.currentMoveCallout.innerHTML = `
        <span>Bước tiếp theo <strong>#${mv.step}</strong>:</span>
        <span>Trượt <span class="inline-swatch" style="background:${b.hex}"></span> <strong>Khối ${mv.blockLabel}</strong> (${b.colorName})</span>
        <span><strong>${mv.dirArrow} ${mv.dirText} ${mv.distance} ô</strong></span>
      `;
    } else if (state.solution && total > 0) {
      els.currentMoveCallout.className = 'move-callout done';
      els.currentMoveCallout.textContent = `🎉 Khối mục tiêu T đã thoát ra EXIT sau đúng ${total} bước tối ưu!`;
    } else if (state.solution && total === 0) {
      els.currentMoveCallout.className = 'move-callout done';
      els.currentMoveCallout.textContent = '🎉 Khối mục tiêu T đã ở sẵn cửa EXIT!';
    }

    const items = els.movesList.querySelectorAll('.move-item');
    items.forEach((el, i) => {
      el.classList.toggle('active', i === state.stepIdx);
      el.classList.toggle('passed', i < state.stepIdx);
      if (i === state.stepIdx) el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });

    drawSourceCanvas();
    drawBoardCanvas();
    if (window.PuzzleHub && window.PuzzleHub.notifyHudUpdate) window.PuzzleHub.notifyHudUpdate();
  }

  // --- Manual Edit Interactions on Board Canvas ---

  function canvasToCell(e) {
    const m = getBoardMetrics();
    const rect = els.boardCanvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * m.width;
    const y = ((e.clientY - rect.top) / rect.height) * m.height;
    const c = Math.floor((x - m.pad) / m.cell);
    const r = Math.floor((y - m.pad) / m.cell);
    if (r < 0 || r >= m.N || c < 0 || c >= m.N) return null;
    return { r, c };
  }

  function blockAtCell(blocks, r, c) {
    return blocks.findIndex((b) =>
      b.orient === 'H'
        ? (r === b.r && c >= b.c && c < b.c + b.length)
        : (c === b.c && r >= b.r && r < b.r + b.length)
    );
  }

  els.boardCanvas.addEventListener('mousedown', (e) => {
    if (!state.editMode) return;
    const cell = canvasToCell(e);
    if (!cell) return;
    const hit = blockAtCell(state.baseBlocks, cell.r, cell.c);
    if (hit !== -1) {
      if (e.shiftKey) {
        state.baseBlocks.forEach((b, idx) => {
          b.isTarget = (idx === hit);
          if (b.isTarget) { b.hex = '#ff4b5c'; b.colorName = 'Đỏ (Mục tiêu)'; }
        });
      } else {
        state.baseBlocks.splice(hit, 1);
      }
      relabelBlocks();
      state.solution = null;
      state.simStates = [state.baseBlocks.map((b) => ({ ...b }))];
      state.stepIdx = 0;
      els.diagBadge.textContent = `${state.baseBlocks.length} khối · Lưới ${state.gridSize}×${state.gridSize}`;
      drawSourceCanvas();
      drawBoardCanvas();
      return;
    }
    state.dragStart = cell;
    state.dragCur = cell;
    drawBoardCanvas();
  });

  els.boardCanvas.addEventListener('mousemove', (e) => {
    if (!state.editMode || !state.dragStart) return;
    const cell = canvasToCell(e);
    if (cell) {
      state.dragCur = cell;
      drawBoardCanvas();
    }
  });

  window.addEventListener('mouseup', () => {
    if (!state.editMode || !state.dragStart || !state.dragCur) return;
    const a = state.dragStart, b = state.dragCur;
    state.dragStart = null; state.dragCur = null;
    const dr = Math.abs(b.r - a.r), dc = Math.abs(b.c - a.c);
    const orient = dc >= dr ? 'H' : 'V';
    const r0 = orient === 'H' ? a.r : Math.min(a.r, b.r);
    const c0 = orient === 'V' ? a.c : Math.min(a.c, b.c);
    const len = (orient === 'H' ? dc : dr) + 1;
    if (len >= 2) {
      // Check no overlap
      let overlap = false;
      for (let k = 0; k < len; k++) {
        const rr = orient === 'H' ? r0 : r0 + k;
        const cc = orient === 'H' ? c0 + k : c0;
        if (blockAtCell(state.baseBlocks, rr, cc) !== -1) overlap = true;
      }
      if (!overlap) {
        const hasTarget = state.baseBlocks.some((x) => x.isTarget);
        const makeTarget = !hasTarget && orient === 'H';
        state.baseBlocks.push({
          id: state.baseBlocks.length,
          label: '',
          isTarget: makeTarget,
          orient,
          r: r0,
          c: c0,
          length: len,
          rgb: makeTarget ? [255, 75, 92] : [56, 189, 248],
          hex: makeTarget ? '#ff4b5c' : '#38bdf8',
          colorName: makeTarget ? 'Đỏ (Mục tiêu)' : 'Xanh dương'
        });
        relabelBlocks();
        state.solution = null;
        state.simStates = [state.baseBlocks.map((x) => ({ ...x }))];
        state.stepIdx = 0;
        els.diagBadge.textContent = `${state.baseBlocks.length} khối · Lưới ${state.gridSize}×${state.gridSize}`;
      }
    }
    drawSourceCanvas();
    drawBoardCanvas();
    if (window.PuzzleHub && window.PuzzleHub.notifyHudUpdate) window.PuzzleHub.notifyHudUpdate();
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

  els.gridSizeSelect.addEventListener('change', () => {
    if (state.img) analyzeImageAndSolve();
  });
  els.countModeSelect.addEventListener('change', () => {
    if (state.baseBlocks.length) runSolver();
  });

  els.solveBtn.addEventListener('click', () => {
    state.editMode = false;
    els.editModeBtn.textContent = '✏️ Chỉnh bàn cờ: Tắt';
    els.editModeBtn.classList.remove('btn-warning-active');
    els.editHint.classList.add('hidden');
    runSolver();
  });

  els.reanalyzeBtn.addEventListener('click', () => analyzeImageAndSolve());

  els.editModeBtn.addEventListener('click', () => {
    stopAutoPlay();
    state.editMode = !state.editMode;
    els.editModeBtn.textContent = `✏️ Chỉnh bàn cờ: ${state.editMode ? 'Bật' : 'Tắt'}`;
    els.editModeBtn.classList.toggle('btn-warning-active', state.editMode);
    els.editHint.classList.toggle('hidden', !state.editMode);
    if (state.editMode) {
      state.stepIdx = 0;
      state.simStates = [state.baseBlocks.map((b) => ({ ...b }))];
      drawBoardCanvas();
    } else if (state.solution) {
      updateUI();
    }
  });

  els.firstStepBtn.addEventListener('click', () => { stopAutoPlay(); state.stepIdx = 0; updateUI(); });
  els.prevStepBtn.addEventListener('click', () => {
    stopAutoPlay();
    if (state.stepIdx > 0) { state.stepIdx--; updateUI(); }
  });
  els.nextStepBtn.addEventListener('click', () => {
    stopAutoPlay();
    if (state.solution && state.stepIdx < state.solution.moves.length) { state.stepIdx++; updateUI(); }
  });
  els.autoPlayBtn.addEventListener('click', () => {
    if (!state.solution) return;
    if (state.autoTimer) { stopAutoPlay(); return; }
    if (state.stepIdx >= state.solution.moves.length) { state.stepIdx = 0; updateUI(); }
    els.autoPlayBtn.textContent = '⏸ Tạm dừng';
    state.autoTimer = setInterval(() => {
      if (!state.solution || state.stepIdx >= state.solution.moves.length) { stopAutoPlay(); return; }
      state.stepIdx++;
      updateUI();
    }, 750);
  });

  els.copyMovesBtn.addEventListener('click', async () => {
    if (!state.solution) return;
    const text = state.solution.moves
      .map((mv) => `${mv.step}. Khối ${mv.blockLabel} ${mv.dirArrow} ${mv.dirText} ${mv.distance} ô`)
      .join('\n');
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
    if (!isActiveGame() || !state.solution || !state.solution.moves.length) return;
    if (e.target && ['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName)) return;
    if (e.key === 'ArrowRight') {
      e.preventDefault(); stopAutoPlay();
      if (state.stepIdx < state.solution.moves.length) { state.stepIdx++; updateUI(); }
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault(); stopAutoPlay();
      if (state.stepIdx > 0) { state.stepIdx--; updateUI(); }
    } else if (e.key === 'Home') {
      e.preventDefault(); stopAutoPlay();
      state.stepIdx = 0; updateUI();
    }
  });

  if (window.PuzzleHub) {
    window.PuzzleHub.games.game3 = {
      name: '🟥 Unblock Matrix',
      autoContinuous: true,
      analyzeFromCanvas: (canvas, opts) => analyzeImageAndSolve(canvas, Boolean(opts && opts.isLive)),
      getHudSnapshot: () => {
        const mv = getActiveMove();
        const total = state.solution ? state.solution.moves.length : 0;
        let headline = 'Chưa có lời giải';
        let subline = 'Hãy bật Live Capture hoặc dán ảnh Unblock Matrix';
        if (mv) {
          const b = state.baseBlocks[mv.blockIdx];
          headline = `Khối ${mv.blockLabel} (${b.colorName}) ${mv.dirArrow} ${mv.dirText} ${mv.distance} ô`;
          subline = `Bước ${mv.step} / ${total} · Tối ưu ngắn nhất`;
        } else if (state.solution) {
          headline = `🎉 Đã thoát EXIT (${total} bước)!`;
          subline = 'Bàn cờ đã hoàn thành';
        }
        return {
          title: '🟥 Unblock Matrix',
          headline,
          subline,
          canvasEl: els.boardCanvas,
          canStep: total > 0,
          stepText: total > 0 ? `${Math.min(state.stepIdx, total)}/${total}` : '',
          prevStep: () => { stopAutoPlay(); if (state.stepIdx > 0) { state.stepIdx--; updateUI(); } },
          nextStep: () => { stopAutoPlay(); if (state.solution && state.stepIdx < total) { state.stepIdx++; updateUI(); } }
        };
      }
    };
  }
})();
