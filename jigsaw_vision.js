/**
 * jigsaw_vision.js - Automatic Jigsaw Shift Piece Detector & Seam Feature Extractor
 * Scales proportionally to any image resolution, grid size (RxC), and tray layout.
 * Works in both Browser (Canvas ImageData) and Node.js. Zero external dependencies.
 */

(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.JigsawVision = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function rgbToLab(r, g, b) {
    let sr = r / 255, sg = g / 255, sb = b / 255;
    sr = sr > 0.04045 ? Math.pow((sr + 0.055) / 1.055, 2.4) : sr / 12.92;
    sg = sg > 0.04045 ? Math.pow((sg + 0.055) / 1.055, 2.4) : sg / 12.92;
    sb = sb > 0.04045 ? Math.pow((sb + 0.055) / 1.055, 2.4) : sb / 12.92;

    const x = (sr * 0.4124564 + sg * 0.3575761 + sb * 0.1804375) / 0.95047;
    const y = (sr * 0.2126729 + sg * 0.7151522 + sb * 0.0721750);
    const z = (sr * 0.0193339 + sg * 0.1191920 + sb * 0.9503041) / 1.08883;

    const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
    const fx = f(x), fy = f(y), fz = f(z);
    return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
  }

  function median(arr) {
    if (!arr.length) return 0;
    const s = arr.slice().sort((a, b) => a - b);
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }

  function estimateTrayBackground(data, w, h) {
    // Dominant color inside the central 90% of the image (inside any outer frame)
    const bins = new Map();
    const x0 = Math.floor(w * 0.04), x1 = Math.ceil(w * 0.96);
    const y0 = Math.floor(h * 0.05), y1 = Math.ceil(h * 0.95);
    const sx = Math.max(1, Math.floor((x1 - x0) / 110));
    const sy = Math.max(1, Math.floor((y1 - y0) / 110));

    for (let y = y0; y < y1; y += sy) {
      for (let x = x0; x < x1; x += sx) {
        const p = (y * w + x) * 4;
        const r = data[p], g = data[p + 1], b = data[p + 2];
        const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
        const cur = bins.get(key);
        if (cur) { cur.c++; cur.r += r; cur.g += g; cur.b += b; }
        else bins.set(key, { c: 1, r, g, b });
      }
    }
    let best = null;
    for (const v of bins.values()) {
      if (!best || v.c > best.c) best = v;
    }
    return [
      Math.round(best.r / best.c),
      Math.round(best.g / best.c),
      Math.round(best.b / best.c)
    ];
  }

  function detectTrayBounds(data, w, h, bg) {
    // Exclude outer thin border/frame if present (scans inward up to 8% from edges to find uniform tray interior)
    const isBg = (x, y) => {
      const p = (y * w + x) * 4;
      return Math.abs(data[p] - bg[0]) + Math.abs(data[p + 1] - bg[1]) + Math.abs(data[p + 2] - bg[2]) <= 24;
    };

    const maxMX = Math.floor(w * 0.08);
    const maxMY = Math.floor(h * 0.09);

    let xLo = Math.floor(w * 0.03), xHi = Math.ceil(w * 0.97);
    let yLo = Math.floor(h * 0.05), yHi = Math.ceil(h * 0.95);

    // Find first column from left/right that is predominantly tray bg (>70% bg)
    for (let x = 2; x < maxMX; x++) {
      let bgCnt = 0, tot = 0;
      for (let y = maxMY; y < h - maxMY; y += 4) { tot++; if (isBg(x, y)) bgCnt++; }
      if (bgCnt / tot > 0.72) { xLo = x; break; }
    }
    for (let x = w - 3; x > w - maxMX; x--) {
      let bgCnt = 0, tot = 0;
      for (let y = maxMY; y < h - maxMY; y += 4) { tot++; if (isBg(x, y)) bgCnt++; }
      if (bgCnt / tot > 0.72) { xHi = x; break; }
    }
    for (let y = 2; y < maxMY; y++) {
      let bgCnt = 0, tot = 0;
      for (let x = xLo; x < xHi; x += 4) { tot++; if (isBg(x, y)) bgCnt++; }
      if (bgCnt / tot > 0.72) { yLo = y; break; }
    }
    for (let y = h - 3; y > h - maxMY; y--) {
      let bgCnt = 0, tot = 0;
      for (let x = xLo; x < xHi; x += 4) { tot++; if (isBg(x, y)) bgCnt++; }
      if (bgCnt / tot > 0.72) { yHi = y; break; }
    }

    return { xLo, xHi, yLo, yHi };
  }

  function findPeriodicPeaks(proj, lo, hi, minValRatio, smoothHalf) {
    const len = proj.length;
    const sm = new Float64Array(len);
    const win = smoothHalf * 2 + 1;
    let maxSm = 0;
    for (let i = lo; i < hi; i++) {
      let s = 0;
      const a = Math.max(lo, i - smoothHalf);
      const b = Math.min(hi - 1, i + smoothHalf);
      for (let k = a; k <= b; k++) s += proj[k];
      sm[i] = s / win;
      if (sm[i] > maxSm) maxSm = sm[i];
    }

    const minVal = maxSm * minValRatio;
    const rawPeaks = [];
    for (let i = lo + smoothHalf; i < hi - smoothHalf; i++) {
      if (sm[i] < minVal) continue;
      let isMax = true;
      for (let k = i - smoothHalf; k <= i + smoothHalf; k++) {
        if (sm[k] > sm[i]) { isMax = false; break; }
      }
      if (isMax) {
        if (!rawPeaks.length || i - rawPeaks[rawPeaks.length - 1] >= smoothHalf * 2) {
          rawPeaks.push(i);
        }
      }
    }

    if (rawPeaks.length < 2) return rawPeaks;

    // Estimate dominant pitch from adjacent peak diffs and refine linear lattice
    const diffs = [];
    for (let i = 1; i < rawPeaks.length; i++) diffs.push(rawPeaks[i] - rawPeaks[i - 1]);
    const medDiff = median(diffs);

    // Filter out spurious peaks too close together (< 0.7 * medDiff)
    const clean = [rawPeaks[0]];
    for (let i = 1; i < rawPeaks.length; i++) {
      if (rawPeaks[i] - clean[clean.length - 1] >= medDiff * 0.72) {
        clean.push(rawPeaks[i]);
      }
    }
    if (clean.length < 2) return clean;

    // Fit uniform grid c_i = c0 + i * pitch
    const totalSpan = clean[clean.length - 1] - clean[0];
    const count = Math.round(totalSpan / medDiff) + 1;
    const pitch = totalSpan / Math.max(1, count - 1);
    let offsetSum = 0;
    for (const pk of clean) {
      const idx = Math.round((pk - clean[0]) / pitch);
      offsetSum += pk - idx * pitch;
    }
    const c0 = offsetSum / clean.length;
    const lattice = [];
    for (let i = 0; i < count; i++) {
      lattice.push(c0 + i * pitch);
    }
    return lattice;
  }

  function analyzeJigsawImage(imageData) {
    const w = imageData.width;
    const h = imageData.height;
    const data = imageData.data;

    const bg = estimateTrayBackground(data, w, h);
    const bgLuma = (bg[0] + bg[1] + bg[2]) / 3;
    const { xLo, xHi, yLo, yHi } = detectTrayBounds(data, w, h, bg);

    const fgThresh = 16;
    const floodBgThresh = 22;
    const dBgAt = (x, y) => {
      if (x < 0 || x >= w || y < 0 || y >= h) return 0;
      const p = (y * w + x) * 4;
      return Math.abs(data[p] - bg[0]) + Math.abs(data[p + 1] - bg[1]) + Math.abs(data[p + 2] - bg[2]);
    };
    const isFg = (x, y) => dBgAt(x, y) > fgThresh;

    // 1. Project foreground onto Y first (unaffected by centered/half-shifted rows!)
    const yProj = new Int32Array(h);
    for (let y = yLo; y < yHi; y++) {
      for (let x = xLo; x < xHi; x++) {
        if (isFg(x, y)) yProj[y]++;
      }
    }

    const smoothY = Math.max(6, Math.round((yHi - yLo) * 0.022));
    const ys = findPeriodicPeaks(yProj, yLo, yHi, 0.20, smoothY);

    if (ys.length < 2) {
      return {
        ok: false,
        error: 'Không phát hiện được lưới mảnh ghép trong ảnh. Hãy đảm bảo ảnh chụp rõ khung chứa các mảnh ghép.'
      };
    }

    const pitchY = (ys[ys.length - 1] - ys[0]) / (ys.length - 1);
    // Compute per-row horizontal foreground projections (full row height including top/bottom tabs)
    const bandH = Math.round(pitchY * 0.48);
    const rowProjs = [];
    const rowTotals = [];
    let maxRowTotal = 0;
    for (let r = 0; r < ys.length; r++) {
      const rp = new Float64Array(w);
      const ya = Math.max(yLo, Math.round(ys[r] - bandH));
      const yb = Math.min(yHi - 1, Math.round(ys[r] + bandH));
      let tot = 0;
      for (let y = ya; y <= yb; y++) {
        for (let x = xLo; x < xHi; x++) {
          if (isFg(x, y)) {
            rp[x]++;
            tot++;
          }
        }
      }
      rowProjs.push(rp);
      rowTotals.push(tot);
      if (tot > maxRowTotal) maxRowTotal = tot;
    }

    // Build global X projection using ONLY full-width rows (excludes shorter centered bottom row!)
    const xProjFull = new Int32Array(w);
    const fullRowCount = ys.length > 1
      ? rowTotals.filter((t, idx) => idx < ys.length - 1 && t >= maxRowTotal * 0.82).length
      : 1;
    for (let r = 0; r < ys.length; r++) {
      const useRow = (ys.length === 1) ||
        (fullRowCount > 0 ? (r < ys.length - 1 && rowTotals[r] >= maxRowTotal * 0.82) : (rowTotals[r] >= maxRowTotal * 0.82));
      if (!useRow) continue;
      const rp = rowProjs[r];
      for (let x = xLo; x < xHi; x++) xProjFull[x] += rp[x];
    }

    const smoothX = Math.max(6, Math.round(pitchY * 0.22));
    const xsFull = findPeriodicPeaks(xProjFull, xLo, xHi, 0.18, smoothX);

    if (xsFull.length < 2) {
      return {
        ok: false,
        error: 'Không phát hiện được lưới mảnh ghép trong ảnh. Hãy đảm bảo ảnh chụp rõ khung chứa các mảnh ghép.'
      };
    }

    const pitchX = (xsFull[xsFull.length - 1] - xsFull[0]) / (xsFull.length - 1);
    const c0Full = xsFull[0];
    const pitch = Math.min(pitchX, pitchY);

    // Helper: Outside-in flood-fill silhouette mask around (cx, cy) keeping ONLY component containing center.
    // Eliminates neighboring tabs, mouse cursors, and dark background-like interiors enclosed by a piece border!
    const maskRx = Math.max(10, Math.round(pitchX * 0.50));
    const maskRy = Math.max(10, Math.round(pitchY * 0.50));
    const maskW = maskRx * 2 + 1;
    const maskH = maskRy * 2 + 1;

    function buildPieceSilhouette(cxF, cyF) {
      const icx = Math.round(cxF);
      const icy = Math.round(cyF);
      const mx0 = icx - maskRx;
      const my0 = icy - maskRy;

      // 1. Flood-fill background inward from window perimeter where dBg <= floodBgThresh
      const bgMask = new Uint8Array(maskW * maskH);
      const q = new Int32Array(maskW * maskH);
      let qHead = 0, qTail = 0;

      const tryBg = (lx, ly) => {
        const idx = ly * maskW + lx;
        if (bgMask[idx]) return;
        if (dBgAt(mx0 + lx, my0 + ly) <= floodBgThresh) {
          bgMask[idx] = 1;
          q[qTail++] = idx;
        }
      };

      for (let lx = 0; lx < maskW; lx++) {
        tryBg(lx, 0);
        tryBg(lx, maskH - 1);
      }
      for (let ly = 0; ly < maskH; ly++) {
        tryBg(0, ly);
        tryBg(maskW - 1, ly);
      }

      while (qHead < qTail) {
        const cur = q[qHead++];
        const lx = cur % maskW;
        const ly = (cur / maskW) | 0;
        if (lx > 0) tryBg(lx - 1, ly);
        if (lx + 1 < maskW) tryBg(lx + 1, ly);
        if (ly > 0) tryBg(lx, ly - 1);
        if (ly + 1 < maskH) tryBg(lx, ly + 1);
      }

      // 2. Keep ONLY 4-connected foreground component touching the core center seed
      const pieceMask = new Uint8Array(maskW * maskH);
      let seedIdx = -1;
      const seedR = Math.max(2, Math.round(pitch * 0.08));
      outerSeed:
      for (let rad = 0; rad <= seedR; rad++) {
        for (let dy = -rad; dy <= rad; dy++) {
          for (let dx = -rad; dx <= rad; dx++) {
            const lx = maskRx + dx;
            const ly = maskRy + dy;
            const idx = ly * maskW + lx;
            if (!bgMask[idx]) {
              seedIdx = idx;
              break outerSeed;
            }
          }
        }
      }

      let area = 0;
      if (seedIdx >= 0) {
        let pHead = 0, pTail = 0;
        pieceMask[seedIdx] = 1;
        q[pTail++] = seedIdx;
        area = 1;
        while (pHead < pTail) {
          const cur = q[pHead++];
          const lx = cur % maskW;
          const ly = (cur / maskW) | 0;
          if (lx > 0) {
            const ni = cur - 1;
            if (!bgMask[ni] && !pieceMask[ni]) { pieceMask[ni] = 1; q[pTail++] = ni; area++; }
          }
          if (lx + 1 < maskW) {
            const ni = cur + 1;
            if (!bgMask[ni] && !pieceMask[ni]) { pieceMask[ni] = 1; q[pTail++] = ni; area++; }
          }
          if (ly > 0) {
            const ni = cur - maskW;
            if (!bgMask[ni] && !pieceMask[ni]) { pieceMask[ni] = 1; q[pTail++] = ni; area++; }
          }
          if (ly + 1 < maskH) {
            const ni = cur + maskW;
            if (!bgMask[ni] && !pieceMask[ni]) { pieceMask[ni] = 1; q[pTail++] = ni; area++; }
          }
        }
      }

      return { mx0, my0, mask: pieceMask, area };
    }

    // 2. Per-row horizontal phase alignment (handles 0-shift AND 0.5-pitch centered rows!)
    const coreHalf = Math.max(4, Math.round(pitchX * 0.24));
    const gapHalf = Math.max(2, Math.round(pitchX * 0.10));
    const probeR = Math.max(5, Math.round(pitch * 0.18));
    const probeStep = Math.max(1, Math.round(probeR / 5));
    const rawCenters = [];
    let maxTrayCols = 0;

    for (let r = 0; r < ys.length; r++) {
      const cy = ys[r];
      const rp = rowProjs[r];

      // Search horizontal comb phase s in [0, pitchX)
      let bestShift = 0;
      let bestSc = -1e18;
      const steps = Math.max(20, Math.round(pitchX * 2));
      for (let si = 0; si < steps; si++) {
        const sh = (si / steps) * pitchX;
        let x = c0Full + sh;
        while (x - pitchX >= xLo + pitchX * 0.20) x -= pitchX;
        let sc = 0;
        for (; x <= xHi - pitchX * 0.20; x += pitchX) {
          const ix = Math.round(x);
          const gx = Math.round(x + pitchX * 0.5);
          for (let dx = -coreHalf; dx <= coreHalf; dx++) {
            const xx = ix + dx;
            if (xx >= xLo && xx < xHi) sc += rp[xx];
          }
          for (let dx = -gapHalf; dx <= gapHalf; dx++) {
            const xx = gx + dx;
            if (xx >= xLo && xx < xHi) sc -= rp[xx] * 1.4;
          }
        }
        if (sc > bestSc) {
          bestSc = sc;
          bestShift = sh;
        }
      }

      // Snap to clean 0 or 0.5 * pitchX alignment when within 14% of pitchX
      const frac = bestShift / pitchX;
      let snappedShift = bestShift;
      if (frac < 0.14 || frac > 0.86) snappedShift = 0;
      else if (Math.abs(frac - 0.5) < 0.14) snappedShift = 0.5 * pitchX;

      let xStart = c0Full + snappedShift;
      while (xStart - pitchX >= xLo + pitchX * 0.25) xStart -= pitchX;

      let colIdx = 0;
      for (let cx = xStart; cx <= xHi - pitchX * 0.25; cx += pitchX) {
        let fgCnt = 0, tot = 0;
        for (let oy = -probeR; oy <= probeR; oy += probeStep) {
          for (let ox = -probeR; ox <= probeR; ox += probeStep) {
            tot++;
            if (isFg(Math.round(cx + ox), Math.round(cy + oy))) fgCnt++;
          }
        }
        const fgFrac = fgCnt / tot;
        let occupied = fgFrac >= 0.28;
        if (!occupied && fgFrac >= 0.08) {
          // Even a solid dark-navy piece matching tray bg is enclosed inside its outline stroke
          const sil = buildPieceSilhouette(cx, cy);
          if (sil.area >= pitch * pitch * 0.22) occupied = true;
        }
        if (occupied) {
          rawCenters.push({ trayR: r, trayC: colIdx++, cx, cy });
        }
      }
      if (colIdx > maxTrayCols) maxTrayCols = colIdx;
    }

    if (rawCenters.length < 4) {
      return {
        ok: false,
        error: `Chỉ phát hiện được ${rawCenters.length} mảnh ghép. Hãy thử ảnh rõ hơn hoặc cắt gọn vùng mảnh ghép.`
      };
    }

    // 3. Auto-detect exact core square boundaries (offL, offR, offT, offB) relative to piece centers!
    // Uses brightness-invariant fg-drop + outward luma drop across shoulder tangent offsets (~0.19..0.23 * pitch).
    const sh1 = Math.round(pitch * 0.19);
    const sh2 = Math.round(pitch * 0.23);
    const dMin = Math.max(6, Math.round(pitch * 0.21));
    const dMax = Math.round(pitch * 0.42);

    function findBevelOffset(axis, sign) {
      let bestBevelD = -1, bestBevelDrop = -1e9, bestBevelLuma = 0;
      let bestFgD = dMin, bestFgDrop = -1e9;
      let lastFg = dMin;

      for (let d = dMin; d <= dMax; d++) {
        let lSum = 0, lOutSum = 0, lCnt = 0, fgCnt = 0, fgOutCnt = 0;
        for (const rc of rawCenters) {
          for (const s of [-sh2, -sh1, sh1, sh2]) {
            const x = Math.round(rc.cx + (axis === 'x' ? sign * d : s));
            const y = Math.round(rc.cy + (axis === 'y' ? sign * d : s));
            const xo = Math.round(rc.cx + (axis === 'x' ? sign * (d + 2) : s));
            const yo = Math.round(rc.cy + (axis === 'y' ? sign * (d + 2) : s));
            if (x >= 0 && x < w && y >= 0 && y < h && xo >= 0 && xo < w && yo >= 0 && yo < h) {
              const p = (y * w + x) * 4;
              const po = (yo * w + xo) * 4;
              lSum += (data[p] + data[p + 1] + data[p + 2]) / 3;
              lOutSum += (data[po] + data[po + 1] + data[po + 2]) / 3;
              lCnt++;
              if (isFg(x, y)) fgCnt++;
              if (isFg(xo, yo)) fgOutCnt++;
            }
          }
        }
        if (!lCnt) continue;
        const avgL = lSum / lCnt;
        const lDrop = (lSum - lOutSum) / lCnt;
        const fgF = fgCnt / lCnt;
        const fgDrop = (fgCnt - fgOutCnt) / lCnt;
        if (fgF >= 0.55) lastFg = d;

        if (fgF >= 0.70) {
          if (lDrop > bestBevelDrop) {
            bestBevelDrop = lDrop;
            bestBevelD = d;
            bestBevelLuma = avgL;
          }
          if (fgDrop > bestFgDrop) {
            bestFgDrop = fgDrop;
            bestFgD = d;
          }
        }
      }

      if (bestBevelD >= 0 && bestBevelDrop > 28 && bestBevelLuma > bgLuma + 22) {
        return { d: bestBevelD, hasBevel: true };
      }
      return { d: bestFgDrop > 0.35 ? bestFgD : lastFg, hasBevel: false };
    }

    const bL = findBevelOffset('x', -1);
    const bR = findBevelOffset('x', +1);
    const bT = findBevelOffset('y', -1);
    const bB = findBevelOffset('y', +1);

    const coreW = bL.d + bR.d;
    const coreH = bT.d + bB.d;
    const hasBevel = bL.hasBevel || bR.hasBevel || bT.hasBevel || bB.hasBevel;
    const hw = coreW / 2;
    const hh = coreH / 2;

    const pieces = rawCenters.map((rc, idx) => {
      const xL = rc.cx - bL.d;
      const xR = rc.cx + bR.d;
      const yT = rc.cy - bT.d;
      const yB = rc.cy + bB.d;
      return {
        id: idx,
        trayR: rc.trayR,
        trayC: rc.trayC,
        xL, xR, yT, yB,
        cx: (xL + xR) / 2,
        cy: (yT + yB) / 2,
        w: coreW,
        h: coreH,
        e: { T: 0, R: 0, B: 0, L: 0 }
      };
    });

    // 4. Build per-piece flood-fill silhouettes and classify all 4 edges (T, R, B, L) into +1 (TAB), -1 (BLANK), 0 (FLAT)
    const silhouettes = pieces.map((p) => buildPieceSilhouette(p.cx, p.cy));

    const outStart = Math.max(3, Math.round(coreW * 0.10));
    const outEnd = Math.max(outStart + 3, Math.round(coreW * 0.23));
    const outSpan = Math.max(2, Math.round(coreW * 0.08));
    const inStart = 0;
    const inEnd = Math.max(4, Math.round(coreW * 0.11));
    const inSpan = Math.max(2, Math.round(coreW * 0.06));

    for (let idx = 0; idx < pieces.length; idx++) {
      const p = pieces[idx];
      const sil = silhouettes[idx];
      const useSil = sil.area >= coreW * coreH * 0.45;
      const isPiecePx = (gx, gy) => {
        if (!useSil) return isFg(gx, gy);
        const lx = Math.round(gx) - sil.mx0;
        const ly = Math.round(gy) - sil.my0;
        if (lx < 0 || lx >= maskW || ly < 0 || ly >= maskH) return false;
        return sil.mask[ly * maskW + lx] === 1;
      };

      for (const side of ['T', 'R', 'B', 'L']) {
        const bd = (side === 'T' || side === 'B') ? hh : hw;
        let outFg = 0, outTot = 0;
        for (let d = Math.round(bd + outStart); d <= Math.round(bd + outEnd); d++) {
          for (let s = -outSpan; s <= outSpan; s++) {
            const x = Math.round(p.cx + (side === 'L' ? -d : side === 'R' ? d : s));
            const y = Math.round(p.cy + (side === 'T' ? -d : side === 'B' ? d : s));
            outTot++;
            if (isPiecePx(x, y)) outFg++;
          }
        }
        let inFg = 0, inTot = 0;
        for (let d = Math.round(bd - inEnd); d <= Math.round(bd - inStart); d++) {
          for (let s = -inSpan; s <= inSpan; s++) {
            const x = Math.round(p.cx + (side === 'L' ? -d : side === 'R' ? d : s));
            const y = Math.round(p.cy + (side === 'T' ? -d : side === 'B' ? d : s));
            inTot++;
            if (isPiecePx(x, y)) inFg++;
          }
        }
        const outRatio = outTot ? outFg / outTot : 0;
        const inRatio = inTot ? inFg / inTot : 1;
        p.e[side] = outRatio > 0.45 ? 1 : (inRatio < 0.65 ? -1 : 0);
      }
    }

    // 5. Infer assembled puzzle grid size R_grid x C_grid from flat borders
    const N = pieces.length;
    const flatT = pieces.filter((p) => p.e.T === 0).length;
    const flatB = pieces.filter((p) => p.e.B === 0).length;
    const flatL = pieces.filter((p) => p.e.L === 0).length;
    const flatR = pieces.filter((p) => p.e.R === 0).length;

    let R = flatL;
    let C = flatT;
    const shapeConsistent = (
      flatT === flatB &&
      flatL === flatR &&
      R >= 2 && C >= 2 &&
      R * C === N &&
      pieces.filter((p) => p.e.T === 0 && p.e.L === 0).length === 1 &&
      pieces.filter((p) => p.e.T === 0 && p.e.R === 0).length === 1 &&
      pieces.filter((p) => p.e.B === 0 && p.e.L === 0).length === 1 &&
      pieces.filter((p) => p.e.B === 0 && p.e.R === 0).length === 1
    );

    if (!shapeConsistent) {
      // Try best factor pair close to detected border counts
      let bestPair = null, bestErr = Infinity;
      for (let r = 2; r * r <= N; r++) {
        if (N % r !== 0) continue;
        const c = N / r;
        for (const [rr, cc] of [[r, c], [c, r]]) {
          const err = Math.abs(rr - flatL) + Math.abs(rr - flatR) + Math.abs(cc - flatT) + Math.abs(cc - flatB);
          if (err < bestErr) { bestErr = err; bestPair = [rr, cc]; }
        }
      }
      if (bestPair) { R = bestPair[0]; C = bestPair[1]; }
    }

    // 6. Auto-detect exact tab crown depth & blank wall depth from piece silhouettes!
    let uTab = Math.round(coreW * 0.255);
    let uBlank = Math.round(coreW * 0.255);
    const tabDepths = [];
    const blankDepths = [];
    const uMaxScan = Math.round(coreW * 0.42);
    for (let idx = 0; idx < pieces.length; idx++) {
      const p = pieces[idx];
      const sil = silhouettes[idx];
      if (sil.area < coreW * coreH * 0.45) continue;
      const isP = (gx, gy) => {
        const lx = Math.round(gx) - sil.mx0;
        const ly = Math.round(gy) - sil.my0;
        return lx >= 0 && lx < maskW && ly >= 0 && ly < maskH && sil.mask[ly * maskW + lx] === 1;
      };
      for (const [side, edgePos, sign] of [['R', p.xR, +1], ['L', p.xL, -1]]) {
        if (p.e[side] === 1) {
          let far = 0;
          for (let u = 1; u <= uMaxScan; u++) {
            if (isP(edgePos + sign * u, p.cy)) far = u;
          }
          if (far >= Math.round(coreW * 0.14)) tabDepths.push(far);
        } else if (p.e[side] === -1) {
          let far = 0;
          for (let u = 1; u <= uMaxScan; u++) {
            if (!isP(edgePos - sign * u, p.cy)) far = u;
          }
          if (far >= Math.round(coreW * 0.14)) blankDepths.push(far);
        }
      }
    }
    if (tabDepths.length) uTab = Math.round(median(tabDepths));
    // Interlocking tab and blank share identical geometric depth; blank's shadow/bevel shrinks raw !mask depth
    uBlank = blankDepths.length ? Math.max(uTab, Math.round(median(blankDepths))) : uTab;

    // Extract clean CIELAB seam profiles (shoulders + tab crown / blank wall, skipping bevel!)
    const inset1 = hasBevel ? Math.max(3, Math.round(coreW * 0.06)) : Math.max(1, Math.round(coreW * 0.03));
    const inset2 = inset1 + Math.max(2, Math.round(coreW * 0.04));

    const labMap = new Map();
    const getLab = (x, y) => {
      const cx_ = Math.max(0, Math.min(w - 1, Math.round(x)));
      const cy_ = Math.max(0, Math.min(h - 1, Math.round(y)));
      const key = cy_ * w + cx_;
      let v = labMap.get(key);
      if (!v) {
        const idx = key * 4;
        v = rgbToLab(data[idx], data[idx + 1], data[idx + 2]);
        labMap.set(key, v);
      }
      return v;
    };

    const shStart = Math.round(coreW * 0.215);
    const shEnd = Math.round(coreW * 0.435);
    const shStep = Math.max(1, Math.round(coreW / 50));
    const tabSpan = Math.max(2, Math.round(coreW * 0.08));

    const shoulderVs = [];
    for (let v = -shEnd; v <= -shStart; v += shStep) shoulderVs.push(v);
    for (let v = shStart; v <= shEnd; v += shStep) shoulderVs.push(v);

    const profiles = pieces.map((p) => {
      const prof = { T: null, R: null, B: null, L: null };
      for (const side of ['T', 'R', 'B', 'L']) {
        const e = p.e[side];
        if (e === 0) continue;

        const toXY = (uFromBevel, v) => {
          if (side === 'R') return [p.xR + uFromBevel, p.cy + v];
          if (side === 'L') return [p.xL - uFromBevel, p.cy + v];
          if (side === 'B') return [p.cx + v, p.yB + uFromBevel];
          return [p.cx + v, p.yT - uFromBevel];
        };

        const pts = [];
        // 1. Straight shoulders (clean photo pixels inside bevel)
        for (let k = 0; k < shoulderVs.length; k++) {
          const v = shoulderVs[k];
          const [x1, y1] = toXY(-inset1, v);
          const [x2, y2] = toXY(-inset2, v);
          pts.push([getLab(x1, y1), getLab(x2, y2), 1.0]);
        }

        // 2. Tab crown vs Blank back wall (clean photo pixels past +-uTab / +-uBlank bevel)
        for (let v = -tabSpan; v <= tabSpan; v += shStep) {
          if (e === 1) {
            const [x1, y1] = toXY(uTab - inset1, v);
            const [x2, y2] = toXY(uTab - inset2, v);
            pts.push([getLab(x1, y1), getLab(x2, y2), 0.85]);
          } else {
            const [x1, y1] = toXY(-(uBlank + inset1), v);
            const [x2, y2] = toXY(-(uBlank + inset2), v);
            pts.push([getLab(x1, y1), getLab(x2, y2), 0.85]);
          }
        }
        prof[side] = pts;
      }
      return prof;
    });

    // Check if the tray itself is already an in-place R x C grid (for swap-mode detection!)
    const isInPlaceGrid = (ys.length === R && maxTrayCols === C && pieces.length === R * C);

    return {
      ok: true,
      bg,
      fgThresh,
      trayRows: ys.length,
      trayCols: maxTrayCols,
      pitchX,
      pitchY,
      coreW,
      coreH,
      uTab,
      uBlank,
      hasBevel,
      R,
      C,
      shapeConsistent,
      isInPlaceGrid,
      pieces,
      profiles
    };
  }

  return {
    analyzeJigsawImage,
    rgbToLab
  };
});
