/**
 * pokemon_app.js - Controller for Game 6: Pokemon / Pikachu (Onet Connect)
 * Optimized for continuous Live Screen Capture + Always-On-Top Floating PiP HUD,
 * while also supporting manual image upload / Ctrl+V paste and full step-by-step replay.
 */

(function () {
  'use strict';

  const BATCH_COLORS = [
    { stroke: '#22d3ee', fill: 'rgba(34, 211, 238, 0.24)', badgeBg: '#06b6d4', badgeText: '#031520' }, // #1 Cyan
    { stroke: '#facc15', fill: 'rgba(250, 204, 21, 0.20)', badgeBg: '#eab308', badgeText: '#1a1400' }, // #2 Yellow
    { stroke: '#f472b6', fill: 'rgba(244, 114, 182, 0.20)', badgeBg: '#ec4899', badgeText: '#1f0412' }, // #3 Pink
    { stroke: '#4ade80', fill: 'rgba(74, 222, 128, 0.18)', badgeBg: '#22c55e', badgeText: '#031c0d' }, // #4 Green
    { stroke: '#c084fc', fill: 'rgba(192, 132, 252, 0.18)', badgeBg: '#a855f7', badgeText: '#160524' }, // #5 Purple
    { stroke: '#fb923c', fill: 'rgba(251, 146, 60, 0.18)', badgeBg: '#f97316', badgeText: '#1f0b02' }   // #6 Orange
  ];

  const els = {
    dropzone: document.getElementById('pkDropzone'),
    fileInput: document.getElementById('pkFileInput'),
    quickLiveBtn: document.getElementById('pkQuickLiveBtn'),
    quickPipBtn: document.getElementById('pkQuickPipBtn'),
    shiftSelect: document.getElementById('pkShiftSelect'),
    gridSelect: document.getElementById('pkGridSelect'),
    batchSelect: document.getElementById('pkBatchSelect'),
    statusBanner: document.getElementById('pkStatusBanner'),
    workspace: document.getElementById('pkWorkspace'),
    sourceCanvas: document.getElementById('pkSourceCanvas'),
    boardCanvas: document.getElementById('pkBoardCanvas'),
    diagBadge: document.getElementById('pkDiagBadge'),
    solveBadge: document.getElementById('pkSolveBadge'),
    playbackBar: document.getElementById('pkPlaybackBar'),
    firstStepBtn: document.getElementById('pkFirstStepBtn'),
    prevStepBtn: document.getElementById('pkPrevStepBtn'),
    nextStepBtn: document.getElementById('pkNextStepBtn'),
    autoPlayBtn: document.getElementById('pkAutoPlayBtn'),
    stepCounter: document.getElementById('pkStepCounter'),
    currentMoveCallout: document.getElementById('pkCurrentMoveCallout'),
    solveBtn: document.getElementById('pkSolveBtn'),
    unlockBoxBtn: document.getElementById('pkUnlockBoxBtn'),
    reanalyzeBtn: document.getElementById('pkReanalyzeBtn'),
    applyFirstBtn: document.getElementById('pkApplyFirstBtn'),
    movesSection: document.getElementById('pkMovesSection'),
    movesList: document.getElementById('pkMovesList'),
    copyMovesBtn: document.getElementById('pkCopyMovesBtn')
  };

  const state = {
    img: null,
    srcCanvasCache: null,
    imageData: null,
    vision: null,
    rows: 8,
    cols: 12,
    baseGrid: null,
    classMap: {},
    iconSprites: {},       // classId -> offscreen canvas thumbnail
    solution: null,
    simGrids: [],          // grid snapshots for step 0..M
    stepIdx: 0,
    autoTimer: null,
    shiftMode: 'none',
    gridOverride: 'auto',
    batchMode: '3',
    // Live Capture calibration lock
    lockedBox: null,
    prevPrototypes: null,
    prevOccupiedCount: 0,
    lastGridHash: null,
    // Interactive click selection on digital board
    selectedCell: null
  };

  function isActiveGame() {
    return window.PuzzleHub && window.PuzzleHub.activeGame === 'game6';
  }

  function showStatus(msg, type = 'info') {
    els.statusBanner.textContent = msg;
    els.statusBanner.className = `status-banner ${type}`;
    els.statusBanner.classList.remove('hidden');
  }

  function cloneGrid(g) {
    return g.map((row) => row.slice());
  }

  function gridHash(g) {
    if (!g) return '';
    return g.map((row) => row.join(',')).join(';');
  }

  function countOccupied(g) {
    if (!g) return 0;
    let n = 0;
    for (const row of g) for (const v of row) if (v > 0) n++;
    return n;
  }

  function parseGridOverride() {
    if (!state.gridOverride || state.gridOverride === 'auto') return {};
    const parts = state.gridOverride.split('x');
    if (parts.length !== 2) return {};
    return { rows: parseInt(parts[0], 10) || 0, cols: parseInt(parts[1], 10) || 0 };
  }

  function stopAutoPlay() {
    if (state.autoTimer) {
      clearInterval(state.autoTimer);
      state.autoTimer = null;
      els.autoPlayBtn.textContent = '▶ Tự chạy';
    }
  }

  function resetLiveCalibration() {
    state.lockedBox = null;
    state.prevPrototypes = null;
    state.prevOccupiedCount = 0;
    state.lastGridHash = null;
    state.iconSprites = {};
  }

  function roundRectPath(ctx, x, y, w, h, r) {
    const rad = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') ctx.roundRect(x, y, w, h, rad);
    else ctx.rect(x, y, w, h);
  }

  function formatCoord(r, c) {
    return `(H${r + 1}, C${c + 1})`;
  }

  // --- Sprite Extraction for Crisp Digital Board Thumbnails ---

  function extractIconSprites(srcCanvas, det) {
    if (!srcCanvas || !det || !det.classMap) return;
    const size = 64;
    for (const [idStr, info] of Object.entries(det.classMap)) {
      const id = Number(idStr);
      // Keep clean earlier sprite during Live Capture so thumbnails stay sharp
      if (state.iconSprites[id] && det.usedLocked) continue;
      const ex = info.exemplar;
      if (!ex || !ex.rect) continue;
      const c = document.createElement('canvas');
      c.width = size;
      c.height = size;
      const ctx = c.getContext('2d');
      const padX = ex.rect.w * 0.06;
      const padY = ex.rect.h * 0.06;
      ctx.drawImage(
        srcCanvas,
        ex.rect.x + padX,
        ex.rect.y + padY,
        Math.max(1, ex.rect.w - padX * 2),
        Math.max(1, ex.rect.h - padY * 2),
        0,
        0,
        size,
        size
      );
      state.iconSprites[id] = c;
    }
  }

  // --- Image Loading (Upload / Paste / Live Capture) ---

  function handleFile(file) {
    if (!file || !file.type.startsWith('image/')) {
      showStatus('Vui lòng chọn tệp ảnh hợp lệ (PNG, JPG, WebP...).', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        resetLiveCalibration();
        state.img = img;
        analyzeAndSolve(null, false);
      };
      img.onerror = () => showStatus('Không thể đọc ảnh này.', 'error');
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  }

  function analyzeAndSolve(srcCanvas = null, isLive = false) {
    if (!state.img && !srcCanvas) return false;
    stopAutoPlay();
    state.selectedCell = null;

    let workCanvas;
    if (srcCanvas) {
      workCanvas = srcCanvas;
      state.img = srcCanvas;
    } else {
      const maxDim = 1280;
      const scale = Math.min(1, maxDim / Math.max(state.img.width, state.img.height));
      const w = Math.max(1, Math.round(state.img.width * scale));
      const h = Math.max(1, Math.round(state.img.height * scale));
      workCanvas = document.createElement('canvas');
      workCanvas.width = w;
      workCanvas.height = h;
      workCanvas.getContext('2d').drawImage(state.img, 0, 0, w, h);
    }

    state.srcCanvasCache = workCanvas;
    const ctx = workCanvas.getContext('2d', { willReadFrequently: true });
    state.imageData = ctx.getImageData(0, 0, workCanvas.width, workCanvas.height);

    const override = parseGridOverride();
    const useLock = isLive && state.lockedBox && state.gridOverride === 'auto';

    let det = PokemonVision.analyzePokemonImage(state.imageData, {
      ...override,
      lockedBox: useLock ? state.lockedBox : null,
      prevPrototypes: useLock ? state.prevPrototypes : null
    });

    // If a brand new level just appeared (occupied count jumped up noticeably), re-detect cleanly!
    if (isLive && useLock && det.ok && state.prevOccupiedCount > 0 && det.occupiedCount > state.prevOccupiedCount + 4) {
      resetLiveCalibration();
      det = PokemonVision.analyzePokemonImage(state.imageData, { ...override });
    }

    if (det.cleared && isLive) {
      // Entire board cleared!
      state.vision = det;
      state.baseGrid = cloneGrid(det.grid);
      state.prevOccupiedCount = 0;
      state.lastGridHash = gridHash(det.grid);
      state.solution = {
        ok: true,
        solved: true,
        moves: [],
        immediateBatch: [],
        availableNow: 0,
        remainingTiles: 0,
        remainingPairs: 0,
        shiftMode: state.shiftMode,
        elapsedMs: 0
      };
      state.simGrids = [cloneGrid(det.grid)];
      state.stepIdx = 0;
      els.diagBadge.textContent = `${det.rows}×${det.cols} · Đã dọn sạch!`;
      showStatus('🎉 Chúc mừng! Bàn chơi Pokemon đã được dọn sạch hoàn toàn!', 'success');
      updateStepUI();
      return { ok: true, unchanged: false };
    }

    if (isLive && !det.ok) {
      return { ok: false, unchanged: false };
    }

    const newHash = det.ok ? gridHash(det.grid) : null;
    if (isLive && det.ok && newHash === state.lastGridHash && state.solution) {
      // Board state unchanged (e.g. only mouse hover moved) — update source preview silently without resetting UI
      state.vision = det;
      drawSourceCanvas();
      return { ok: true, unchanged: true };
    }

    state.vision = det;
    els.dropzone.classList.add('compact');
    els.workspace.classList.remove('hidden');

    if (!det.ok) {
      state.baseGrid = null;
      state.solution = null;
      els.diagBadge.textContent = 'Chưa nhận diện được';
      els.solveBadge.classList.add('hidden');
      els.playbackBar.classList.add('hidden');
      els.movesSection.classList.add('hidden');
      showStatus(det.error || (det.warnings && det.warnings[0]) || 'Không nhận diện được bàn chơi Pokemon.', 'error');
      drawSourceCanvas();
      if (window.PuzzleHub && window.PuzzleHub.notifyHudUpdate) window.PuzzleHub.notifyHudUpdate();
      return { ok: false, unchanged: false };
    }

    // Lock calibration for subsequent Live Capture frames (survives end-game empty edges!)
    if (!state.lockedBox || !det.usedLocked) {
      state.lockedBox = det.box;
    }
    if (det.prototypes && det.prototypes.length && det.oddCount === 0) {
      state.prevPrototypes = det.prototypes;
    }
    state.prevOccupiedCount = det.occupiedCount;
    state.lastGridHash = newHash;

    state.rows = det.rows;
    state.cols = det.cols;
    state.baseGrid = cloneGrid(det.grid);
    state.classMap = det.classMap;
    extractIconSprites(workCanvas, det);

    els.diagBadge.textContent = `${det.rows}×${det.cols} · ${det.occupiedCount} ô (${det.typeCount} loại)${det.usedLocked ? ' · 🔒 Khóa khung' : ''}`;

    runSolver(isLive);
    return { ok: true, unchanged: false };
  }

  // --- Solving ---

  function runSolver(isLive = false) {
    if (!state.baseGrid) return;
    stopAutoPlay();
    state.selectedCell = null;

    const occ = countOccupied(state.baseGrid);
    const res = PokemonSolver.solvePokemonBoard(state.baseGrid, {
      shiftMode: state.shiftMode,
      maxTimeMs: isLive ? 140 : 320,
      maxNodes: isLive ? 18000 : 40000
    });
    state.solution = res;
    state.stepIdx = 0;

    // Precompute board snapshots for step-by-step playback
    state.simGrids = [cloneGrid(state.baseGrid)];
    if (res.moves && res.moves.length) {
      let cur = cloneGrid(state.baseGrid);
      for (const mv of res.moves) {
        cur = PokemonSolver.applyMove(cur, mv.r1, mv.c1, mv.r2, mv.c2, state.shiftMode);
        state.simGrids.push(cur);
      }
    }

    if (occ === 0) {
      els.solveBadge.textContent = '🎉 Hoàn thành!';
      els.solveBadge.className = 'badge success';
      els.solveBadge.classList.remove('hidden');
      els.playbackBar.classList.add('hidden');
      els.movesSection.classList.add('hidden');
      showStatus('🎉 Đã nối hết toàn bộ các cặp trên bàn chơi!', 'success');
      updateStepUI();
      return;
    }

    if (!res.ok) {
      els.solveBadge.textContent = 'Cần Shuffle';
      els.solveBadge.className = 'badge warning';
      els.solveBadge.classList.remove('hidden');
      els.playbackBar.classList.add('hidden');
      els.movesSection.classList.add('hidden');
      showStatus(res.error || 'Không còn cặp nào nối được trên bàn cờ hiện tại.', 'warning');
      updateStepUI();
      return;
    }

    const oddWarn = state.vision && state.vision.oddCount > 0
      ? ` (Lưu ý: có ${state.vision.oddCount} nhóm bị lẻ do chuột/hiệu ứng che)`
      : '';

    if (res.solved) {
      els.solveBadge.textContent = `✓ Giải trọn ${res.moves.length}/${res.remainingPairs} cặp · ${res.elapsedMs}ms`;
      els.solveBadge.className = 'badge success';
      showStatus(
        `Đã tìm ra chuỗi nối trọn vẹn ${res.moves.length} cặp không bị kẹt (${res.elapsedMs}ms) · Đang hiện ${getActiveHighlightMoves().length} cặp kế tiếp!${oddWarn}`,
        oddWarn ? 'warning' : 'success'
      );
    } else {
      els.solveBadge.textContent = `${res.moves.length}/${res.remainingPairs} cặp · ${res.availableNow} cặp ăn ngay`;
      els.solveBadge.className = 'badge';
      showStatus(
        `Tìm thấy chuỗi nối ${res.moves.length}/${res.remainingPairs} cặp (${res.availableNow} cặp đang nối được ngay) · ${res.elapsedMs}ms.${oddWarn}`,
        'info'
      );
    }
    els.solveBadge.classList.remove('hidden');
    els.playbackBar.classList.remove('hidden');
    els.movesSection.classList.remove('hidden');

    renderMovesList();
    updateStepUI();
  }

  // --- Highlight Move Set Selection (1 / 3 / 5 / All Available) ---

  function getActiveHighlightMoves() {
    const res = state.solution;
    if (!res || !res.ok || !res.moves.length) return [];

    // When replaying past step 0, focus strictly on the active step being viewed
    if (state.stepIdx > 0) {
      const mv = res.moves[state.stepIdx];
      return mv ? [{ ...mv, badgeNum: mv.step, readyNow: true, nowPath: mv.path }] : [];
    }

    if (state.batchMode === 'all') {
      const avail = res.availablePairs || [];
      return avail.slice(0, 12).map((m, i) => ({
        ...m,
        step: i + 1,
        badgeNum: i + 1,
        readyNow: true,
        nowPath: m.path
      }));
    }

    const limit = parseInt(state.batchMode, 10) || 3;
    const batch = res.immediateBatch || [];
    return batch.slice(0, limit).map((m, i) => ({
      ...m,
      badgeNum: i + 1
    }));
  }

  // --- Canvas Drawing (Source Screenshot + Digital Board with Outer-Border Path Routing) ---

  function drawConnectOverlay(ctx, moves, geom) {
    // geom: { x0, y0, cw, ch, rows, cols, marginFactor }
    const { x0, y0, cw, ch, rows, cols } = geom;
    const padOutX = geom.padOutX !== undefined ? geom.padOutX : cw * 0.42;
    const padOutY = geom.padOutY !== undefined ? geom.padOutY : ch * 0.42;

    function cellCenter(r, c) {
      let px, py;
      if (c < 0) px = x0 - padOutX;
      else if (c >= cols) px = x0 + cols * cw + padOutX;
      else px = x0 + (c + 0.5) * cw;

      if (r < 0) py = y0 - padOutY;
      else if (r >= rows) py = y0 + rows * ch + padOutY;
      else py = y0 + (r + 0.5) * ch;

      return [px, py];
    }

    // Draw back-to-front so Pair #1 is always on top and sharpest!
    for (let idx = moves.length - 1; idx >= 0; idx--) {
      const mv = moves[idx];
      const pal = BATCH_COLORS[idx % BATCH_COLORS.length];
      const isPrimary = idx === 0;
      const path = mv.nowPath || mv.path;

      ctx.save();

      // 1. Tile highlight frames
      const inset = Math.max(2, Math.min(cw, ch) * 0.05);
      const radius = Math.max(5, Math.min(cw, ch) * 0.14);
      for (const [r, c] of [[mv.r1, mv.c1], [mv.r2, mv.c2]]) {
        const tx = x0 + c * cw + inset;
        const ty = y0 + r * ch + inset;
        const tw = cw - inset * 2;
        const th = ch - inset * 2;

        ctx.fillStyle = pal.fill;
        roundRectPath(ctx, tx, ty, tw, th, radius);
        ctx.fill();

        ctx.strokeStyle = pal.stroke;
        ctx.lineWidth = isPrimary ? Math.max(3.5, cw * 0.075) : Math.max(2.5, cw * 0.052);
        if (isPrimary) {
          ctx.shadowColor = pal.stroke;
          ctx.shadowBlur = 12;
        }
        roundRectPath(ctx, tx, ty, tw, th, radius);
        ctx.stroke();
        ctx.shadowBlur = 0;
      }

      // 2. Connecting orthogonal polyline (0-2 turns)
      if (path && path.length >= 2) {
        ctx.beginPath();
        path.forEach(([r, c], pi) => {
          const [px, py] = cellCenter(r, c);
          if (pi === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        // Dark outline under neon line for contrast
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = 'rgba(3, 16, 28, 0.85)';
        ctx.lineWidth = isPrimary ? Math.max(7, cw * 0.12) : Math.max(4.5, cw * 0.08);
        if (!mv.readyNow) ctx.setLineDash([8, 6]);
        ctx.stroke();

        ctx.strokeStyle = pal.stroke;
        ctx.lineWidth = isPrimary ? Math.max(4, cw * 0.07) : Math.max(2.6, cw * 0.045);
        if (isPrimary) {
          ctx.shadowColor = pal.stroke;
          ctx.shadowBlur = 8;
        }
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.shadowBlur = 0;
      }

      // 3. Numbered corner badges (1, 2, 3...) on both tiles
      const badgeR = Math.max(9, Math.min(cw, ch) * (isPrimary ? 0.22 : 0.19));
      const label = String(mv.badgeNum || mv.step || (idx + 1));
      for (const [r, c] of [[mv.r1, mv.c1], [mv.r2, mv.c2]]) {
        const bx = x0 + c * cw + badgeR + 2;
        const by = y0 + r * ch + badgeR + 2;

        ctx.beginPath();
        ctx.arc(bx, by, badgeR, 0, Math.PI * 2);
        ctx.fillStyle = pal.badgeBg;
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();

        ctx.fillStyle = pal.badgeText;
        ctx.font = `900 ${Math.round(badgeR * 1.15)}px -apple-system, BlinkMacSystemFont, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, bx, by + 0.5);
      }

      ctx.restore();
    }
  }

  function drawSourceCanvas() {
    const canvas = els.sourceCanvas;
    if (!canvas || !state.srcCanvasCache) return;
    const src = state.srcCanvasCache;
    canvas.width = src.width;
    canvas.height = src.height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(src, 0, 0);

    if (!state.vision || !state.vision.box) return;
    const box = state.vision.box;

    // Subtle detected grid frame outline
    ctx.save();
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.35)';
    ctx.lineWidth = 2;
    ctx.strokeRect(box.bx0, box.by0, box.bw, box.bh);
    ctx.restore();

    const moves = getActiveHighlightMoves();
    if (moves.length) {
      drawConnectOverlay(ctx, moves, {
        x0: box.bx0,
        y0: box.by0,
        cw: box.cw,
        ch: box.ch,
        rows: state.rows,
        cols: state.cols,
        padOutX: Math.min(box.cw * 0.32, Math.max(8, box.bx0 - 4)),
        padOutY: Math.min(box.ch * 0.32, Math.max(8, box.by0 - 4))
      });
    }
  }

  function getBoardMetrics() {
    const R = state.rows || 8;
    const C = state.cols || 12;
    // Target crisp ~680px wide canvas (great for both main view and Floating PiP HUD)
    const padL = 32;
    const padT = 30;
    const padR = 24;
    const padB = 24;
    const cell = Math.max(36, Math.min(60, Math.floor((660 - padL - padR) / C)));
    const W = padL + C * cell + padR;
    const H = padT + R * cell + padB;
    return { R, C, cell, padL, padT, padR, padB, W, H };
  }

  function drawBoardCanvas() {
    const canvas = els.boardCanvas;
    if (!canvas) return;
    const grid = state.simGrids[state.stepIdx] || state.baseGrid;
    if (!grid) return;

    const m = getBoardMetrics();
    canvas.width = m.W;
    canvas.height = m.H;
    const ctx = canvas.getContext('2d');

    // Deep dark navy board backdrop (with breathing room around edges for outer-border paths!)
    ctx.fillStyle = '#041424';
    ctx.fillRect(0, 0, m.W, m.H);

    // Outer board container box
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.28)';
    ctx.lineWidth = 2;
    roundRectPath(ctx, m.padL - 4, m.padT - 4, m.C * m.cell + 8, m.R * m.cell + 8, 10);
    ctx.stroke();

    // Column & Row headers (1..C, 1..R)
    ctx.fillStyle = '#7dd3fc';
    ctx.font = '700 12px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let c = 0; c < m.C; c++) {
      ctx.fillText(String(c + 1), m.padL + (c + 0.5) * m.cell, 13);
    }
    for (let r = 0; r < m.R; r++) {
      ctx.fillText(String(r + 1), 14, m.padT + (r + 0.5) * m.cell);
    }

    // Draw cells
    const gap = 3;
    for (let r = 0; r < m.R; r++) {
      for (let c = 0; c < m.C; c++) {
        const x = m.padL + c * m.cell;
        const y = m.padT + r * m.cell;
        const id = grid[r][c];

        if (id === 0) {
          // Empty slot subtle marker
          ctx.fillStyle = 'rgba(255, 255, 255, 0.02)';
          roundRectPath(ctx, x + gap, y + gap, m.cell - gap * 2, m.cell - gap * 2, 7);
          ctx.fill();
          continue;
        }

        const sprite = state.iconSprites[id];
        if (sprite) {
          ctx.save();
          roundRectPath(ctx, x + 2, y + 2, m.cell - 4, m.cell - 4, 8);
          ctx.clip();
          ctx.drawImage(sprite, x + 2, y + 2, m.cell - 4, m.cell - 4);
          ctx.restore();

          ctx.strokeStyle = 'rgba(148, 197, 235, 0.25)';
          ctx.lineWidth = 1;
          roundRectPath(ctx, x + 2, y + 2, m.cell - 4, m.cell - 4, 8);
          ctx.stroke();
        } else {
          const info = state.classMap[id];
          ctx.fillStyle = '#0f2942';
          roundRectPath(ctx, x + 2, y + 2, m.cell - 4, m.cell - 4, 8);
          ctx.fill();
          ctx.strokeStyle = info ? info.color : '#38bdf8';
          ctx.lineWidth = 2;
          ctx.stroke();
          ctx.fillStyle = '#ffffff';
          ctx.font = '800 14px sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(String(id), x + m.cell / 2, y + m.cell / 2);
        }

        // Manual click highlight
        if (state.selectedCell && state.selectedCell.r === r && state.selectedCell.c === c) {
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 3;
          roundRectPath(ctx, x + 2, y + 2, m.cell - 4, m.cell - 4, 8);
          ctx.stroke();
        }
      }
    }

    // Draw active pair highlights & connecting lines (routing cleanly into the padL/padT/padR/padB margin!)
    const moves = getActiveHighlightMoves();
    if (moves.length) {
      drawConnectOverlay(ctx, moves, {
        x0: m.padL,
        y0: m.padT,
        cw: m.cell,
        ch: m.cell,
        rows: m.R,
        cols: m.C,
        padOutX: 11,
        padOutY: 11
      });
    }
  }

  // --- Step & Moves List UI ---

  function renderMovesList() {
    els.movesList.innerHTML = '';
    const res = state.solution;
    if (!res || !res.moves || !res.moves.length) return;

    res.moves.forEach((mv, idx) => {
      const item = document.createElement('div');
      item.className = 'move-item';
      item.dataset.idx = String(idx);
      const info = state.classMap[mv.id];
      const swColor = info ? info.fgHex : '#38bdf8';
      const turnsTxt = mv.turns === 0 ? 'Thẳng' : `${mv.turns} góc`;
      item.innerHTML = `
        <span class="move-idx">#${mv.step}</span>
        <span class="move-arrow">${formatCoord(mv.r1, mv.c1)} ↔ ${formatCoord(mv.r2, mv.c2)}</span>
        <span class="move-color-label">
          <span class="inline-swatch" style="background:${swColor}"></span>
          <span>${turnsTxt}</span>
        </span>
      `;
      item.addEventListener('click', () => {
        stopAutoPlay();
        state.stepIdx = idx;
        updateStepUI();
      });
      els.movesList.appendChild(item);
    });
  }

  function updateStepUI() {
    const res = state.solution;
    const total = res && res.moves ? res.moves.length : 0;
    const idx = Math.max(0, Math.min(total, state.stepIdx));
    state.stepIdx = idx;

    els.stepCounter.textContent = total > 0 ? `Bước ${idx} / ${total}` : '0 / 0';
    els.firstStepBtn.disabled = idx === 0;
    els.prevStepBtn.disabled = idx === 0;
    els.nextStepBtn.disabled = idx >= total;

    if (total === 0) {
      if (countOccupied(state.baseGrid) === 0) {
        els.currentMoveCallout.className = 'move-callout done';
        els.currentMoveCallout.textContent = '🎉 Bàn chơi đã trống hoàn toàn!';
      } else {
        els.currentMoveCallout.className = 'move-callout';
        els.currentMoveCallout.textContent = 'Không có cặp nối hợp lệ — hãy bấm Shuffle trong game.';
      }
    } else if (idx >= total) {
      els.currentMoveCallout.className = 'move-callout done';
      els.currentMoveCallout.textContent = res.solved
        ? `🎉 Hoàn thành sạch bàn sau ${total} cặp nối!`
        : `Đã đi hết chuỗi ${total} cặp tìm được.`;
    } else {
      const mv = res.moves[idx];
      const info = state.classMap[mv.id];
      const swColor = info ? info.fgHex : '#22d3ee';
      const turnsTxt = mv.turns === 0 ? 'Đường thẳng (0 góc)' : `${mv.turns} góc cua`;
      const batch = getActiveHighlightMoves();
      const extraTxt = idx === 0 && batch.length > 1
        ? ` · Đang hiện sẵn ${batch.length} cặp (#1..#${batch.length})`
        : '';
      els.currentMoveCallout.className = 'move-callout';
      els.currentMoveCallout.innerHTML =
        `<span class="inline-swatch" style="background:${swColor}"></span>` +
        `<strong>Cặp #${mv.step}:</strong> ${formatCoord(mv.r1, mv.c1)} ↔ ${formatCoord(mv.r2, mv.c2)}` +
        `<span style="color:#9ec5db;font-size:0.84rem;">(${turnsTxt}${extraTxt})</span>`;
    }

    // Highlight active item in moves list
    const items = els.movesList.querySelectorAll('.move-item');
    items.forEach((el, i) => {
      el.classList.toggle('active', i === idx);
      el.classList.toggle('passed', i < idx);
    });
    const activeEl = items[idx];
    if (activeEl && idx > 0) {
      activeEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }

    drawSourceCanvas();
    drawBoardCanvas();
    if (window.PuzzleHub && window.PuzzleHub.notifyHudUpdate) {
      window.PuzzleHub.notifyHudUpdate();
    }
  }

  // --- Interactive Click on Digital Board (Manual Pair Clear / Shift+Click Erase) ---

  els.boardCanvas.addEventListener('click', (e) => {
    const grid = state.simGrids[state.stepIdx] || state.baseGrid;
    if (!grid) return;
    const m = getBoardMetrics();
    const rect = els.boardCanvas.getBoundingClientRect();
    const sx = (e.clientX - rect.left) * (els.boardCanvas.width / rect.width);
    const sy = (e.clientY - rect.top) * (els.boardCanvas.height / rect.height);
    const c = Math.floor((sx - m.padL) / m.cell);
    const r = Math.floor((sy - m.padT) / m.cell);
    if (r < 0 || r >= m.R || c < 0 || c >= m.C) return;

    // Shift + Click: remove a single cell manually (handy if an animation artifact was mistaken for a tile)
    if (e.shiftKey) {
      if (state.baseGrid && state.baseGrid[r][c] !== 0) {
        state.baseGrid[r][c] = 0;
        state.lastGridHash = gridHash(state.baseGrid);
        runSolver(false);
      }
      return;
    }

    if (grid[r][c] === 0) {
      state.selectedCell = null;
      drawBoardCanvas();
      return;
    }

    // Switch baseGrid to currently viewed step when interacting manually
    if (state.stepIdx > 0) {
      state.baseGrid = cloneGrid(grid);
    }

    if (!state.selectedCell) {
      state.selectedCell = { r, c };
      drawBoardCanvas();
      return;
    }

    const prev = state.selectedCell;
    if (prev.r === r && prev.c === c) {
      state.selectedCell = null;
      drawBoardCanvas();
      return;
    }

    const conn = PokemonSolver.findConnectionPath(state.baseGrid, prev.r, prev.c, r, c);
    if (conn) {
      state.baseGrid = PokemonSolver.applyMove(state.baseGrid, prev.r, prev.c, r, c, state.shiftMode);
      state.lastGridHash = gridHash(state.baseGrid);
      state.selectedCell = null;
      runSolver(false);
    } else {
      state.selectedCell = { r, c };
      drawBoardCanvas();
    }
  });

  // --- Event Listeners ---

  els.dropzone.addEventListener('click', (e) => {
    if (e.target && e.target.closest('button')) return;
    els.fileInput.click();
  });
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

  window.addEventListener('paste', (e) => {
    if (!isActiveGame()) return;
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

  if (els.quickLiveBtn) {
    els.quickLiveBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (window.LiveCapture) {
        window.LiveCapture.setIntervalMs(200);
        if (!window.LiveCapture.isRunning()) {
          window.LiveCapture.startCapture();
        }
      }
    });
  }

  if (els.quickPipBtn) {
    els.quickPipBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (window.LiveCapture) {
        window.LiveCapture.toggleFloatingHud();
      }
    });
  }

  els.shiftSelect.addEventListener('change', () => {
    state.shiftMode = els.shiftSelect.value;
    if (state.baseGrid) runSolver(false);
  });

  els.gridSelect.addEventListener('change', () => {
    state.gridOverride = els.gridSelect.value;
    resetLiveCalibration();
    if (state.img) analyzeAndSolve(null, false);
  });

  els.batchSelect.addEventListener('change', () => {
    state.batchMode = els.batchSelect.value;
    updateStepUI();
  });

  els.solveBtn.addEventListener('click', () => runSolver(false));
  els.unlockBoxBtn.addEventListener('click', () => {
    resetLiveCalibration();
    showStatus('Đã mở khóa khung bàn cờ. Quét khung mới để tự nhận diện lại kích thước & vị trí.', 'info');
    if (state.img) analyzeAndSolve(null, false);
  });
  els.reanalyzeBtn.addEventListener('click', () => {
    resetLiveCalibration();
    analyzeAndSolve(null, false);
  });

  els.applyFirstBtn.addEventListener('click', () => {
    const res = state.solution;
    if (!res || !res.moves || !res.moves.length) return;
    const mv = res.moves[state.stepIdx] || res.moves[0];
    const base = state.simGrids[state.stepIdx] || state.baseGrid;
    state.baseGrid = PokemonSolver.applyMove(base, mv.r1, mv.c1, mv.r2, mv.c2, state.shiftMode);
    state.lastGridHash = gridHash(state.baseGrid);
    runSolver(false);
  });

  els.firstStepBtn.addEventListener('click', () => {
    stopAutoPlay();
    state.stepIdx = 0;
    updateStepUI();
  });
  els.prevStepBtn.addEventListener('click', () => {
    stopAutoPlay();
    if (state.stepIdx > 0) {
      state.stepIdx--;
      updateStepUI();
    }
  });
  els.nextStepBtn.addEventListener('click', () => {
    stopAutoPlay();
    if (state.solution && state.stepIdx < state.solution.moves.length) {
      state.stepIdx++;
      updateStepUI();
    }
  });
  els.autoPlayBtn.addEventListener('click', () => {
    if (state.autoTimer) {
      stopAutoPlay();
      return;
    }
    if (!state.solution || !state.solution.moves.length) return;
    if (state.stepIdx >= state.solution.moves.length) state.stepIdx = 0;
    els.autoPlayBtn.textContent = '⏸ Dừng';
    state.autoTimer = setInterval(() => {
      if (!state.solution || state.stepIdx >= state.solution.moves.length) {
        stopAutoPlay();
        return;
      }
      state.stepIdx++;
      updateStepUI();
    }, 650);
  });

  els.copyMovesBtn.addEventListener('click', () => {
    const res = state.solution;
    if (!res || !res.moves || !res.moves.length) return;
    const text = res.moves
      .map((m) => `${m.step}. ${formatCoord(m.r1, m.c1)} <-> ${formatCoord(m.r2, m.c2)} (${m.turns} goc)`)
      .join('\n');
    navigator.clipboard.writeText(text).then(() => {
      const old = els.copyMovesBtn.textContent;
      els.copyMovesBtn.textContent = '✓ Đã sao chép';
      setTimeout(() => { els.copyMovesBtn.textContent = old; }, 1400);
    }).catch(() => {});
  });

  window.addEventListener('keydown', (e) => {
    if (!isActiveGame()) return;
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || e.target.tagName === 'TEXTAREA')) return;
    if (!state.solution || !state.solution.moves.length) return;
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      stopAutoPlay();
      if (state.stepIdx < state.solution.moves.length) {
        state.stepIdx++;
        updateStepUI();
      }
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      stopAutoPlay();
      if (state.stepIdx > 0) {
        state.stepIdx--;
        updateStepUI();
      }
    } else if (e.key === 'Home') {
      e.preventDefault();
      stopAutoPlay();
      state.stepIdx = 0;
      updateStepUI();
    }
  });

  // --- Register with PuzzleHub & LiveCapture Floating HUD ---

  if (window.PuzzleHub) {
    window.PuzzleHub.games.game6 = {
      name: '⚡ Pokemon (Onet)',
      autoContinuous: true,
      liveSensitive: true,
      onLiveReset: resetLiveCalibration,
      analyzeFromCanvas: (canvas, opts) => analyzeAndSolve(canvas, Boolean(opts && opts.isLive)),
      getHudSnapshot: () => {
        const res = state.solution;
        const batch = getActiveHighlightMoves();
        let headline = 'Đang chờ bàn Pokemon...';
        let subline = 'Bấm "📺 Bật Live Capture" chọn tab game để tự gợi ý nối cặp';

        if (res && res.remainingPairs === 0 && state.baseGrid) {
          headline = '🎉 Đã dọn sạch bàn!';
          subline = 'Chờ màn mới tự động quét...';
        } else if (res && res.deadlock) {
          headline = '⚠️ Hết cặp nối (Cần Shuffle)';
          subline = `Còn ${res.remainingPairs} cặp · Hãy bấm xáo trộn trong game`;
        } else if (batch.length > 0) {
          const m1 = batch[0];
          headline = `#${m1.badgeNum}: ${formatCoord(m1.r1, m1.c1)} ↔ ${formatCoord(m1.r2, m1.c2)} · Còn ${res.remainingPairs} cặp`;
          const nexts = batch.slice(1, 3).map((m) => `#${m.badgeNum} ${formatCoord(m.r1, m.c1)}↔${formatCoord(m.r2, m.c2)}`);
          const solveTag = res.solved ? '✓ Không kẹt' : `${res.availableNow} cặp ăn ngay`;
          subline = nexts.length ? `Tiếp: ${nexts.join(' · ')} (${solveTag})` : `${m1.turns === 0 ? 'Đường thẳng' : m1.turns + ' góc cua'} · ${solveTag}`;
        }

        const total = res && res.moves ? res.moves.length : 0;
        return {
          title: '⚡ Pokemon / Pikachu',
          headline,
          subline,
          canvasEl: els.boardCanvas,
          canStep: total > 0,
          stepText: total > 0 ? `${state.stepIdx}/${total}` : '',
          prevStep: () => {
            if (state.stepIdx > 0) {
              stopAutoPlay();
              state.stepIdx--;
              updateStepUI();
            }
          },
          nextStep: () => {
            if (state.solution && state.stepIdx < state.solution.moves.length) {
              stopAutoPlay();
              state.stepIdx++;
              updateStepUI();
            }
          }
        };
      }
    };
  }
})();
