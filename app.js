(function () {
  'use strict';

  // --- Multi-Game Hub Tab Controller ---
  const hub = {
    activeGame: 'game1',
    listeners: [],
    games: {}
  };
  window.PuzzleHub = hub;

  function notifyHudUpdate() {
    if (window.LiveCapture && typeof window.LiveCapture.refreshHud === 'function') {
      window.LiveCapture.refreshHud();
    }
  }
  hub.notifyHudUpdate = notifyHudUpdate;

  function setActiveGame(gameId, opts = {}) {
    hub.activeGame = gameId;
    document.querySelectorAll('.menu-tab').forEach((btn) => {
      const active = btn.dataset.game === gameId;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    document.querySelectorAll('.game-view').forEach((sec) => {
      sec.classList.toggle('active', sec.id === `view-${gameId}`);
    });
    hub.listeners.forEach((fn) => fn(gameId, opts));
  }
  hub.setActiveGame = setActiveGame;

  document.querySelectorAll('.menu-tab').forEach((btn) => {
    btn.addEventListener('click', () => setActiveGame(btn.dataset.game));
  });

  // --- Game 2: Water Sort Controller ---
  const els = {
    dropzone: document.getElementById('dropzone'),
    fileInput: document.getElementById('fileInput'),
    capacitySelect: document.getElementById('capacitySelect'),
    goalModeSelect: document.getElementById('goalModeSelect'),
    statusBanner: document.getElementById('statusBanner'),
    workspace: document.getElementById('workspace'),
    previewCanvas: document.getElementById('previewCanvas'),
    diagBadge: document.getElementById('diagBadge'),
    paletteBar: document.getElementById('paletteBar'),
    addEmptyTubeBtn: document.getElementById('addEmptyTubeBtn'),
    removeTubeBtn: document.getElementById('removeTubeBtn'),
    solveBtn: document.getElementById('solveBtn'),
    reanalyzeBtn: document.getElementById('reanalyzeBtn'),
    solveBadge: document.getElementById('solveBadge'),
    playbackBar: document.getElementById('playbackBar'),
    firstStepBtn: document.getElementById('firstStepBtn'),
    prevStepBtn: document.getElementById('prevStepBtn'),
    nextStepBtn: document.getElementById('nextStepBtn'),
    autoPlayBtn: document.getElementById('autoPlayBtn'),
    stepCounter: document.getElementById('stepCounter'),
    currentMoveCallout: document.getElementById('currentMoveCallout'),
    tubesBoard: document.getElementById('tubesBoard'),
    movesSection: document.getElementById('movesSection'),
    movesList: document.getElementById('movesList'),
    copyMovesBtn: document.getElementById('copyMovesBtn')
  };

  const state = {
    img: null,
    imageData: null,
    boxes: [],
    rowAssignments: [], // row index per tube
    capacity: 4,
    goalMode: 'full',
    palette: [],        // [{ id, rgb, hex, name }]
    baseTubes: [],      // initial editable tubes (bottom -> top)
    selectedBrush: null, // colorId or 'EMPTY'
    solving: false,
    solution: null,     // result from WaterSortSolver
    simStates: [],      // array of board states [0..moves.length]
    stepIdx: 0,         // 0 = before move 1, M = solved state
    autoTimer: null
  };

  function showStatus(msg, type = 'info') {
    els.statusBanner.textContent = msg;
    els.statusBanner.className = `status-banner ${type}`;
    els.statusBanner.classList.remove('hidden');
  }

  function hideStatus() {
    els.statusBanner.classList.add('hidden');
  }

  function stopAutoPlay() {
    if (state.autoTimer) {
      clearInterval(state.autoTimer);
      state.autoTimer = null;
      els.autoPlayBtn.textContent = '▶ Tự chạy';
    }
  }

  // --- Image Loading (Upload / Drag-Drop / Clipboard Paste) ---

  function handleFile(file) {
    if (!file || !file.type.startsWith('image/')) {
      showStatus('Vui lòng chọn một tệp ảnh hợp lệ (PNG, JPG, WebP...).', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        state.img = img;
        analyzeLoadedImage();
      };
      img.onerror = () => showStatus('Không thể đọc ảnh này.', 'error');
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  }

  function analyzeLoadedImage() {
    if (!state.img) return;
    const maxDim = 1600;
    const scale = Math.min(1, maxDim / Math.max(state.img.width, state.img.height));
    const w = Math.max(1, Math.round(state.img.width * scale));
    const h = Math.max(1, Math.round(state.img.height * scale));
    const off = document.createElement('canvas');
    off.width = w;
    off.height = h;
    off.getContext('2d').drawImage(state.img, 0, 0, w, h);
    analyzeFromCanvas(off, false);
  }

  function analyzeFromCanvas(srcCanvas, isLive = false) {
    stopAutoPlay();
    state.img = srcCanvas;
    const w = srcCanvas.width;
    const h = srcCanvas.height;
    const ctx = srcCanvas.getContext('2d');
    state.imageData = ctx.getImageData(0, 0, w, h);

    state.capacity = parseInt(els.capacitySelect.value, 10) || 4;
    const res = WaterSortVision.analyzeImage(state.imageData, { capacity: state.capacity });

    els.dropzone.classList.add('compact');
    els.workspace.classList.remove('hidden');

    if (!res.ok) {
      if (!isLive) {
        drawPreviewCanvas([]);
        showStatus(res.error, 'error');
      }
      return false;
    }

    // In live mode, ignore mid-animation frames where color counts are incomplete
    if (isLive && res.warnings.length > 0) {
      return false;
    }

    state.boxes = res.boxes;
    state.rowAssignments = res.boxes.map((b) => b.row);
    state.palette = res.palette;
    state.baseTubes = res.tubes.map((t) => t.slice());
    state.selectedBrush = state.palette.length ? state.palette[0].id : 'EMPTY';
    state.solution = null;
    state.simStates = [state.baseTubes.map((t) => t.slice())];
    state.stepIdx = 0;

    drawPreviewCanvas(state.boxes);
    els.diagBadge.textContent = `${res.diagnostics.tubeCount} ống · ${res.diagnostics.colorCount} màu`;

    renderPalette();
    renderBoard();

    if (res.warnings.length > 0) {
      showStatus(`Cần kiểm tra nhẹ: ${res.warnings[0]}`, 'warning');
      els.playbackBar.classList.add('hidden');
      els.movesSection.classList.add('hidden');
      els.solveBadge.classList.add('hidden');
      hub.notifyHudUpdate();
      return false;
    } else {
      hideStatus();
      runSolver();
      return true;
    }
  }

  function drawPreviewCanvas(boxes) {
    if (!state.img) return;
    const canvas = els.previewCanvas;
    const w = state.imageData.width;
    const h = state.imageData.height;
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(state.img, 0, 0, w, h);

    // Highlight active move source/dest directly on the photo too!
    const activeMove = getActiveMove();

    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i];
      const isSrc = activeMove && activeMove.from === i;
      const isDst = activeMove && activeMove.to === i;

      let stroke = 'rgba(34, 211, 238, 0.85)';
      let badgeBg = '#0891b2';
      let lineW = Math.max(2, Math.round(w / 320));

      if (isSrc) {
        stroke = '#f59e0b';
        badgeBg = '#f59e0b';
        lineW = Math.max(4, Math.round(w / 180));
      } else if (isDst) {
        stroke = '#22c55e';
        badgeBg = '#22c55e';
        lineW = Math.max(4, Math.round(w / 180));
      }

      ctx.strokeStyle = stroke;
      ctx.lineWidth = lineW;
      ctx.strokeRect(b.x0, b.y0, b.w, b.h);

      // Number badge at top-center of tube
      const label = String(i + 1);
      const fontSize = Math.max(15, Math.round(b.w * 0.34));
      ctx.font = `700 ${fontSize}px -apple-system, BlinkMacSystemFont, sans-serif`;
      const tw = ctx.measureText(label).width;
      const padX = Math.round(fontSize * 0.45);
      const padY = Math.round(fontSize * 0.25);
      const bw = tw + padX * 2;
      const bh = fontSize + padY * 2;
      const bx = Math.round(b.x0 + b.w / 2 - bw / 2);
      const by = Math.max(2, Math.round(b.y0 - bh * 0.65));

      ctx.fillStyle = badgeBg;
      ctx.beginPath();
      if (typeof ctx.roundRect === 'function') {
        ctx.roundRect(bx, by, bw, bh, 6);
      } else {
        ctx.rect(bx, by, bw, bh);
      }
      ctx.fill();

      ctx.fillStyle = isSrc || isDst ? '#06141d' : '#ffffff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, bx + bw / 2, by + bh / 2 + 1);
    }
  }

  // --- Palette & Interactive Editing ---

  function getColorCounts() {
    const counts = new Map();
    for (const p of state.palette) counts.set(p.id, 0);
    for (const t of state.baseTubes) {
      for (const c of t) counts.set(c, (counts.get(c) || 0) + 1);
    }
    return counts;
  }

  function renderPalette() {
    const counts = getColorCounts();
    els.paletteBar.innerHTML = '';

    for (const col of state.palette) {
      const cnt = counts.get(col.id) || 0;
      const valid = cnt === 0 || cnt === state.capacity;
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'color-chip' +
        (state.selectedBrush === col.id ? ' selected' : '') +
        (!valid ? ' invalid' : '');
      chip.innerHTML = `
        <span class="swatch" style="background:${col.hex}"></span>
        <span>${col.name}</span>
        <span class="chip-count">${cnt}/${state.capacity}</span>
      `;
      chip.addEventListener('click', () => {
        state.selectedBrush = col.id;
        renderPalette();
      });
      els.paletteBar.appendChild(chip);
    }

    // Empty / Erase brush
    const emptyChip = document.createElement('button');
    emptyChip.type = 'button';
    emptyChip.className = 'color-chip' + (state.selectedBrush === 'EMPTY' ? ' selected' : '');
    emptyChip.innerHTML = `
      <span class="swatch empty-swatch"></span>
      <span>Ô trống (Xóa)</span>
    `;
    emptyChip.addEventListener('click', () => {
      state.selectedBrush = 'EMPTY';
      renderPalette();
    });
    els.paletteBar.appendChild(emptyChip);
  }

  function editSlot(tubeIdx, slotFromBottom) {
    // Editing always edits baseTubes and resets playback to step 0
    stopAutoPlay();
    const tube = state.baseTubes[tubeIdx];
    const brush = state.selectedBrush;

    if (brush === 'EMPTY') {
      if (slotFromBottom < tube.length) {
        // Remove this slot (keep gravity clean)
        tube.splice(slotFromBottom, 1);
      }
    } else if (typeof brush === 'number') {
      if (slotFromBottom < tube.length) {
        tube[slotFromBottom] = brush;
      } else if (tube.length < state.capacity) {
        tube.push(brush);
      }
    }

    state.solution = null;
    state.simStates = [state.baseTubes.map((t) => t.slice())];
    state.stepIdx = 0;
    els.playbackBar.classList.add('hidden');
    els.movesSection.classList.add('hidden');
    els.solveBadge.classList.add('hidden');

    renderPalette();
    renderBoard();
    drawPreviewCanvas(state.boxes);

    const val = WaterSortSolver.validateBoard(state.baseTubes, state.capacity);
    if (val.valid) {
      showStatus('Đã cập nhật màu hợp lệ. Nhấn "Tìm lời giải ngắn nhất" để giải lại.', 'info');
    } else {
      showStatus(val.error, 'warning');
    }
  }

  // --- Solving ---

  async function runSolver() {
    if (state.solving) return;
    stopAutoPlay();

    const val = WaterSortSolver.validateBoard(state.baseTubes, state.capacity);
    if (!val.valid) {
      showStatus(val.error, 'warning');
      return;
    }

    state.solving = true;
    state.goalMode = els.goalModeSelect.value;
    els.solveBtn.disabled = true;
    els.solveBtn.textContent = '⏳ Đang tìm lời giải ngắn nhất...';
    showStatus('Đang chạy thuật toán A* tìm đường đi ngắn nhất...', 'info');

    const res = await WaterSortSolver.solveAsync(
      state.baseTubes,
      { capacity: state.capacity, goalMode: state.goalMode, maxNodes: 250000 },
      (prog) => {
        showStatus(`Đang tìm kiếm tối ưu... (đã duyệt ${prog.expanded.toLocaleString()} trạng thái)`, 'info');
      }
    );

    state.solving = false;
    els.solveBtn.disabled = false;
    els.solveBtn.textContent = '⚡ Tìm lời giải ngắn nhất';

    if (!res.solved) {
      state.solution = null;
      els.playbackBar.classList.add('hidden');
      els.movesSection.classList.add('hidden');
      els.solveBadge.classList.add('hidden');
      if (res.unsolvable) {
        showStatus(
          `Màn chơi này KHÔNG THỂ GIẢI được với trạng thái hiện tại (đã vét cạn ${res.visited.toLocaleString()} trạng thái). Hãy kiểm tra xem có bị thiếu ống trống hoặc nhận nhầm màu không.`,
          'error'
        );
      } else {
        showStatus(res.error || 'Vượt quá giới hạn tìm kiếm cho màn chơi này.', 'error');
      }
      return;
    }

    state.solution = res;
    state.simStates = WaterSortSolver.simulateStates(state.baseTubes, res.moves);
    state.stepIdx = 0;

    const tagText = res.optimal
      ? `Tối ưu tuyệt đối · ${res.moves.length} bước · ${res.elapsedMs}ms`
      : `Gần tối ưu · ${res.moves.length} bước · ${res.elapsedMs}ms`;
    els.solveBadge.textContent = tagText;
    els.solveBadge.className = 'badge ' + (res.optimal ? 'success' : 'warning');
    els.solveBadge.classList.remove('hidden');

    if (res.moves.length === 0) {
      showStatus('Các ống nghiệm đã được phân loại hoàn chỉnh rồi!', 'success');
    } else if (res.note) {
      showStatus(`${res.note} Tìm thấy lời giải ${res.moves.length} bước.`, 'warning');
    } else {
      showStatus(
        `Đã tìm thấy lời giải ngắn nhất: ${res.moves.length} bước (duyệt ${res.expanded.toLocaleString()} trạng thái trong ${res.elapsedMs}ms). Dùng phím ← / → để đi từng bước!`,
        'success'
      );
    }

    els.playbackBar.classList.remove('hidden');
    els.movesSection.classList.remove('hidden');
    renderMovesList();
    updatePlaybackUI();
  }

  // --- Playback & Board Rendering ---

  function getActiveMove() {
    if (!state.solution || !state.solution.moves.length) return null;
    if (state.stepIdx < state.solution.moves.length) {
      return state.solution.moves[state.stepIdx];
    }
    return null;
  }

  function getColorInfo(colorId) {
    return state.palette.find((p) => p.id === colorId) || { name: `Màu ${colorId + 1}`, hex: '#94a3b8' };
  }

  function isTubeComplete(tube) {
    if (tube.length !== state.capacity) return false;
    return tube.every((c) => c === tube[0]);
  }

  function renderBoard() {
    const tubes = state.simStates[state.stepIdx] || state.baseTubes;
    const activeMove = getActiveMove();
    els.tubesBoard.innerHTML = '';

    // Group tube indices into their detected rows (or max 7 per row for added tubes)
    const rowMap = new Map();
    for (let i = 0; i < tubes.length; i++) {
      const r = state.rowAssignments[i] !== undefined
        ? state.rowAssignments[i]
        : (state.rowAssignments.length ? state.rowAssignments[state.rowAssignments.length - 1] : 0);
      if (!rowMap.has(r)) rowMap.set(r, []);
      rowMap.get(r).push(i);
    }

    const rowKeys = Array.from(rowMap.keys()).sort((a, b) => a - b);
    for (const rk of rowKeys) {
      const rowDiv = document.createElement('div');
      rowDiv.className = 'tube-row';

      for (const idx of rowMap.get(rk)) {
        const tube = tubes[idx];
        const isSrc = activeMove && activeMove.from === idx;
        const isDst = activeMove && activeMove.to === idx;
        const isDone = isTubeComplete(tube);

        const wrap = document.createElement('div');
        wrap.className = 'tube-wrapper' +
          (isSrc ? ' is-source' : '') +
          (isDst ? ' is-dest' : '') +
          (isDone && !isSrc && !isDst ? ' is-completed' : '');

        const tag = document.createElement('div');
        if (isSrc) {
          tag.className = 'tube-tag source';
          tag.textContent = 'ĐỔ TỪ ĐÂY';
        } else if (isDst) {
          tag.className = 'tube-tag dest';
          tag.textContent = 'ĐỔ VÀO ĐÂY';
        } else if (isDone) {
          tag.className = 'tube-tag done';
          tag.textContent = '✓ XONG';
        } else {
          tag.className = 'tube-tag placeholder';
          tag.textContent = '.';
        }
        wrap.appendChild(tag);

        const glass = document.createElement('div');
        glass.className = 'tube-glass';

        // Render top-to-bottom slots
        for (let s = state.capacity - 1; s >= 0; s--) {
          const slotDiv = document.createElement('div');
          if (s < tube.length) {
            const col = getColorInfo(tube[s]);
            slotDiv.className = 'tube-slot';
            slotDiv.style.background = col.hex;
            slotDiv.title = `Ống ${idx + 1} · Lớp ${s + 1}: ${col.name} (bấm để sửa màu)`;
          } else {
            slotDiv.className = 'tube-slot empty-slot';
            slotDiv.title = `Ống ${idx + 1} · Trống (bấm để thêm màu đang chọn)`;
          }
          slotDiv.addEventListener('click', () => editSlot(idx, s));
          glass.appendChild(slotDiv);
        }
        wrap.appendChild(glass);

        const num = document.createElement('div');
        num.className = 'tube-num';
        num.textContent = String(idx + 1);
        wrap.appendChild(num);

        rowDiv.appendChild(wrap);
      }

      els.tubesBoard.appendChild(rowDiv);
    }
  }

  function renderMovesList() {
    els.movesList.innerHTML = '';
    if (!state.solution) return;

    state.solution.moves.forEach((mv, idx) => {
      const col = getColorInfo(mv.color);
      const item = document.createElement('div');
      item.className = 'move-item';
      item.dataset.idx = String(idx);
      item.innerHTML = `
        <span class="move-idx">#${idx + 1}</span>
        <span class="move-arrow">Ống ${mv.from + 1} → ${mv.to + 1}</span>
        <span class="move-color-label">
          <span class="inline-swatch" style="background:${col.hex}"></span>
          ${mv.amount}× ${col.name}
        </span>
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
    const total = state.solution ? state.solution.moves.length : 0;
    els.stepCounter.textContent = `Bước ${Math.min(state.stepIdx, total)} / ${total}`;
    els.firstStepBtn.disabled = state.stepIdx === 0;
    els.prevStepBtn.disabled = state.stepIdx === 0;
    els.nextStepBtn.disabled = state.stepIdx >= total;

    const mv = getActiveMove();
    if (mv) {
      const col = getColorInfo(mv.color);
      els.currentMoveCallout.className = 'move-callout';
      els.currentMoveCallout.innerHTML = `
        <span>Bước tiếp theo <strong>#${state.stepIdx + 1}</strong>:</span>
        <span>Đổ <strong>${mv.amount} lớp</strong></span>
        <span><span class="inline-swatch" style="background:${col.hex}"></span> <strong>${col.name}</strong></span>
        <span>từ <strong>Ống ${mv.from + 1}</strong> → <strong>Ống ${mv.to + 1}</strong></span>
      `;
    } else if (state.solution && total > 0) {
      els.currentMoveCallout.className = 'move-callout done';
      els.currentMoveCallout.textContent = `🎉 Hoàn thành màn chơi sau đúng ${total} bước!`;
    }

    // Sync active highlight in moves list
    const items = els.movesList.querySelectorAll('.move-item');
    items.forEach((el, i) => {
      el.classList.toggle('active', i === state.stepIdx);
      el.classList.toggle('passed', i < state.stepIdx);
      if (i === state.stepIdx) {
        el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
    });

    renderBoard();
    drawPreviewCanvas(state.boxes);
    hub.notifyHudUpdate();
  }

  // --- Event Listeners ---

  els.dropzone.addEventListener('click', () => els.fileInput.click());
  els.dropzone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      els.fileInput.click();
    }
  });
  els.fileInput.addEventListener('change', (e) => {
    if (e.target.files && e.target.files[0]) handleFile(e.target.files[0]);
    e.target.value = '';
  });

  ['dragenter', 'dragover'].forEach((evt) => {
    els.dropzone.addEventListener(evt, (e) => {
      e.preventDefault();
      els.dropzone.classList.add('dragover');
    });
  });
  ['dragleave', 'drop'].forEach((evt) => {
    els.dropzone.addEventListener(evt, (e) => {
      e.preventDefault();
      els.dropzone.classList.remove('dragover');
    });
  });
  els.dropzone.addEventListener('drop', (e) => {
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (file) handleFile(file);
  });

  // Global clipboard paste (Cmd+V / Ctrl+V) — active only on Game 2 (Water Sort)
  window.addEventListener('paste', (e) => {
    if (hub.activeGame !== 'game2') return;
    const items = e.clipboardData && e.clipboardData.items;
    if (!items) return;
    for (const item of items) {
      if (item.type && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          handleFile(file);
          break;
        }
      }
    }
  });

  els.capacitySelect.addEventListener('change', () => {
    if (state.img) analyzeLoadedImage();
  });
  els.goalModeSelect.addEventListener('change', () => {
    if (state.baseTubes.length) runSolver();
  });

  els.addEmptyTubeBtn.addEventListener('click', () => {
    stopAutoPlay();
    state.baseTubes.push([]);
    const lastRow = state.rowAssignments.length ? state.rowAssignments[state.rowAssignments.length - 1] : 0;
    state.rowAssignments.push(lastRow);
    state.solution = null;
    state.simStates = [state.baseTubes.map((t) => t.slice())];
    state.stepIdx = 0;
    renderPalette();
    renderBoard();
    showStatus(`Đã thêm Ống ${state.baseTubes.length} (trống). Nhấn "Tìm lời giải ngắn nhất" để giải.`, 'info');
  });

  els.removeTubeBtn.addEventListener('click', () => {
    if (state.baseTubes.length <= 2) return;
    stopAutoPlay();
    state.baseTubes.pop();
    state.rowAssignments.pop();
    if (state.boxes.length > state.baseTubes.length) state.boxes.pop();
    state.solution = null;
    state.simStates = [state.baseTubes.map((t) => t.slice())];
    state.stepIdx = 0;
    renderPalette();
    renderBoard();
    drawPreviewCanvas(state.boxes);
    hub.notifyHudUpdate();
  });

  els.solveBtn.addEventListener('click', () => runSolver());
  els.reanalyzeBtn.addEventListener('click', () => analyzeLoadedImage());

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
    if (state.solution && state.stepIdx < state.solution.moves.length) {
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
    if (state.stepIdx >= state.solution.moves.length) {
      state.stepIdx = 0;
      updatePlaybackUI();
    }
    els.autoPlayBtn.textContent = '⏸ Tạm dừng';
    state.autoTimer = setInterval(() => {
      if (!state.solution || state.stepIdx >= state.solution.moves.length) {
        stopAutoPlay();
        return;
      }
      state.stepIdx++;
      updatePlaybackUI();
    }, 950);
  });

  els.copyMovesBtn.addEventListener('click', async () => {
    if (!state.solution) return;
    const text = state.solution.moves
      .map((mv, i) => {
        const col = getColorInfo(mv.color);
        return `${i + 1}. Ống ${mv.from + 1} -> Ống ${mv.to + 1} (${mv.amount}x ${col.name})`;
      })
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

  // Keyboard navigation (Left / Right / Home) — active only on Game 2
  window.addEventListener('keydown', (e) => {
    if (hub.activeGame !== 'game2') return;
    if (!state.solution || !state.solution.moves.length) return;
    if (e.target && ['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName)) return;
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      stopAutoPlay();
      if (state.stepIdx < state.solution.moves.length) {
        state.stepIdx++;
        updatePlaybackUI();
      }
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      stopAutoPlay();
      if (state.stepIdx > 0) {
        state.stepIdx--;
        updatePlaybackUI();
      }
    } else if (e.key === 'Home') {
      e.preventDefault();
      stopAutoPlay();
      state.stepIdx = 0;
      updatePlaybackUI();
    }
  });

  // Register Water Sort with PuzzleHub for Live Capture & Floating PiP HUD
  hub.games.game2 = {
    name: '🧪 Water Sort',
    autoContinuous: true,
    analyzeFromCanvas: (canvas, opts) => analyzeFromCanvas(canvas, Boolean(opts && opts.isLive)),
    getHudSnapshot: () => {
      const mv = getActiveMove();
      const total = state.solution ? state.solution.moves.length : 0;
      let headline = 'Chưa có lời giải';
      let subline = 'Hãy bật Live Capture hoặc dán ảnh Water Sort';
      if (mv) {
        const col = getColorInfo(mv.color);
        headline = `Ống ${mv.from + 1} → Ống ${mv.to + 1} (${mv.amount}× ${col.name})`;
        subline = `Bước ${state.stepIdx + 1} / ${total} · Tối ưu ngắn nhất`;
      } else if (state.solution && total > 0) {
        headline = `🎉 Hoàn thành sau ${total} bước!`;
        subline = 'Tất cả các ống đã gom đủ 1 màu';
      } else if (state.solution && total === 0) {
        headline = '🎉 Đã giải xong!';
        subline = 'Các ống đã đồng màu';
      }
      return {
        title: '🧪 Water Sort',
        headline,
        subline,
        canvasEl: els.previewCanvas,
        canStep: total > 0,
        stepText: total > 0 ? `${Math.min(state.stepIdx, total)}/${total}` : '',
        prevStep: () => { stopAutoPlay(); if (state.stepIdx > 0) { state.stepIdx--; updatePlaybackUI(); } },
        nextStep: () => { stopAutoPlay(); if (state.solution && state.stepIdx < total) { state.stepIdx++; updatePlaybackUI(); } }
      };
    }
  };
})();
