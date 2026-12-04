/**
 * line98_vision.js - Automatic Line 98 (Color Lines) 9x9 Board, Big Ball & Small Preview Ball Detector
 * Handles cropped boards, full-window screenshots with HUD bars, hover outlines,
 * mouse cursors, and grayscale video overlays (e.g. pause icons).
 * Works in Browser (Canvas ImageData) and Node.js. Zero external dependencies.
 */

(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.Line98Vision = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const COLORS = {
    R: { id: 'R', name: 'Đỏ', hex: '#ef4444', symbol: '•' },
    O: { id: 'O', name: 'Cam', hex: '#f97316', symbol: '×' },
    Y: { id: 'Y', name: 'Vàng', hex: '#facc15', symbol: '+' },
    G: { id: 'G', name: 'Xanh lá', hex: '#22c55e', symbol: '△' },
    C: { id: 'C', name: 'Xanh ngọc', hex: '#06b6d4', symbol: '★' },
    B: { id: 'B', name: 'Xanh dương', hex: '#2563eb', symbol: '◇' },
    P: { id: 'P', name: 'Tím', hex: '#a855f7', symbol: 'o' },
    K: { id: 'K', name: 'Hồng', hex: '#ec4899', symbol: '♥' },
    W: { id: 'W', name: 'Trắng', hex: '#e2e8f0', symbol: '○' }
  };

  function rgbToHsl(r, g, b) {
    const rn = r / 255, gn = g / 255, bn = b / 255;
    const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn);
    const l = (max + min) / 2;
    let h = 0, s = 0;
    if (max !== min) {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) * 60;
      else if (max === gn) h = ((bn - rn) / d + 2) * 60;
      else h = ((rn - gn) / d + 4) * 60;
    }
    return [h, s * 100, l * 100];
  }

  function classifyColor(rgb) {
    const [r, g, b] = rgb;
    const mx = Math.max(r, g, b);
    const mn = Math.min(r, g, b);
    if (mn >= 122 && (mx - mn) < 46) return 'W';
    const [h] = rgbToHsl(r, g, b);
    if (h < 14 || h >= 340) return 'R';
    if (h < 38) return 'O';
    if (h < 68) return 'Y';
    if (h < 165) return 'G';
    if (h < 200) return 'C';
    if (h < 248) return 'B';
    if (h < 305) return 'P';
    return 'K';
  }

  function median(arr) {
    if (!arr.length) return 0;
    const s = arr.slice().sort((a, b) => a - b);
    return s[s.length >> 1];
  }

  function findBoardBox(data, w, h, N) {
    const getPx = (x, y) => {
      const cx = Math.max(0, Math.min(w - 1, Math.round(x)));
      const cy = Math.max(0, Math.min(h - 1, Math.round(y)));
      const p = (cy * w + cx) * 4;
      return [data[p], data[p + 1], data[p + 2]];
    };

    // Detect cyan/blue frame & grid lines (stride 1 perpendicular so thin 1px borders are never skipped)
    const xLine = new Int32Array(w);
    const yLine = new Int32Array(h);
    for (let y = 0; y < h; y += 2) {
      const ro = y * w * 4;
      for (let x = 0; x < w; x++) {
        const p = ro + x * 4;
        const r = data[p], g = data[p + 1], b = data[p + 2];
        if (b > 88 && g > 50 && r < 185 && (b - r) > 20) xLine[x] += 2;
      }
    }
    for (let y = 0; y < h; y++) {
      const ro = y * w * 4;
      for (let x = 0; x < w; x += 2) {
        const p = ro + x * 4;
        const r = data[p], g = data[p + 1], b = data[p + 2];
        if (b > 88 && g > 50 && r < 185 && (b - r) > 20) yLine[y] += 2;
      }
    }

    function extractRuns(arr, thr) {
      const out = [];
      for (let i = 0; i < arr.length; i++) {
        if (arr[i] <= thr) continue;
        if (out.length && i <= out[out.length - 1][1] + 6) {
          out[out.length - 1][1] = i;
          if (arr[i] > out[out.length - 1][2]) out[out.length - 1][2] = arr[i];
        } else {
          out.push([i, i, arr[i]]);
        }
      }
      if (out.length > 24) {
        out.sort((a, b) => b[2] - a[2]);
        out.length = 24;
        out.sort((a, b) => a[0] - b[0]);
      }
      return out.map(([a, b]) => (a + b) / 2);
    }

    const minDim = Math.min(w, h);
    let xs = extractRuns(xLine, minDim * 0.25);
    let ys = extractRuns(yLine, minDim * 0.25);

    if (xs.length < 2) xs = [w * 0.01, w * 0.99];
    if (ys.length < 2) ys = [h * 0.01, h * 0.99];

    function checkerScore(x0, y0, x1, y1) {
      const cw = (x1 - x0) / N;
      const ch = (y1 - y0) / N;
      const evenL = [], oddL = [];
      for (let r = 0; r < N; r++) {
        for (let c = 0; c < N; c++) {
          for (const [fx, fy] of [[0.14, 0.14], [0.86, 0.86]]) {
            const [pr, pg, pb] = getPx(x0 + (c + fx) * cw, y0 + (r + fy) * ch);
            const l = (pr + pg + pb) / 3;
            if (l < 80) {
              if ((r + c) % 2 === 0) evenL.push(l);
              else oddL.push(l);
            }
          }
        }
      }
      if (evenL.length < 10 || oddL.length < 10) return 0;
      const me = evenL.reduce((a, b) => a + b, 0) / evenL.length;
      const mo = oddL.reduce((a, b) => a + b, 0) / oddL.length;
      const ve = evenL.reduce((a, v) => a + Math.abs(v - me), 0) / evenL.length;
      const vo = oddL.reduce((a, v) => a + Math.abs(v - mo), 0) / oddL.length;
      return Math.abs(me - mo) - 1.5 * (ve + vo);
    }

    let best = null;
    let bestSc = -1e9;
    const minSide = minDim * 0.26;

    for (let i = 0; i < xs.length; i++) {
      const x0 = xs[i];
      for (let j = i + 1; j < xs.length; j++) {
        const x1 = xs[j];
        const bw = x1 - x0;
        if (bw < minSide) continue;
        for (let k = 0; k < ys.length; k++) {
          const y0 = ys[k];
          for (let l = k + 1; l < ys.length; l++) {
            const y1 = ys[l];
            const bh = y1 - y0;
            if (bh < minSide) continue;
            const sqErr = Math.abs(bw - bh) / Math.max(bw, bh);
            if (sqErr > 0.045) continue;
            const chSc = checkerScore(x0, y0, x1, y1);
            const sc = chSc * 5.0 - sqErr * 80.0 + (bw / minDim) * 25.0;
            if (sc > bestSc) {
              bestSc = sc;
              best = { x0, y0, x1, y1, bw, bh, checkerScore: chSc };
            }
          }
        }
      }
    }

    if (!best) {
      const side = Math.min(w, h) * 0.92;
      const x0 = (w - side) / 2, y0 = (h - side) / 2;
      best = { x0, y0, x1: x0 + side, y1: y0 + side, bw: side, bh: side, checkerScore: 0 };
    }
    return best;
  }

  function analyzeLine98Image(imageData, options = {}) {
    const N = options.gridSize || 9;
    const w = imageData.width;
    const h = imageData.height;
    const data = imageData.data;

    const getPx = (x, y) => {
      const cx = Math.max(0, Math.min(w - 1, Math.round(x)));
      const cy = Math.max(0, Math.min(h - 1, Math.round(y)));
      const p = (cy * w + cx) * 4;
      return [data[p], data[p + 1], data[p + 2]];
    };

    const box = findBoardBox(data, w, h, N);
    const cw = box.bw / N;
    const ch = box.bh / N;

    // Sample empty checkerboard background median
    const bgRs = [], bgGs = [], bgBs = [];
    for (let r = 0; r < N; r++) {
      for (let c = 0; c < N; c++) {
        const [pr, pg, pb] = getPx(box.x0 + (c + 0.14) * cw, box.y0 + (r + 0.14) * ch);
        if (Math.max(pr, pg, pb) < 95) {
          bgRs.push(pr); bgGs.push(pg); bgBs.push(pb);
        }
      }
    }
    const bgMed = bgRs.length
      ? [median(bgRs), median(bgGs), median(bgBs)]
      : [18, 42, 68];

    function isVividBallPixel(rgb) {
      const [r, g, b] = rgb;
      const mx = Math.max(r, g, b);
      const mn = Math.min(r, g, b);
      if (mx < 115) return false;
      if (mx - mn < 46) return false;
      const distBg = Math.hypot(r - bgMed[0], g - bgMed[1], b - bgMed[2]);
      if (distBg < 66) return false;
      return true;
    }

    function isWhiteBallPixel(rgb) {
      const [r, g, b] = rgb;
      const mx = Math.max(r, g, b);
      const mn = Math.min(r, g, b);
      // Bright neutral silver-white ball surface (distinct from dark board bg)
      if (mn < 122 || mx < 145) return false;
      if (mx - mn >= 46) return false;
      const distBg = Math.hypot(r - bgMed[0], g - bgMed[1], b - bgMed[2]);
      return distBg >= 140;
    }

    const bigGrid = Array.from({ length: N }, () => new Array(N).fill(null));
    const smallGrid = Array.from({ length: N }, () => new Array(N).fill(null));
    let bigCount = 0;
    let smallCount = 0;

    const rad = Math.min(cw, ch);
    const step = Math.max(2, Math.round(rad * 0.035));
    const lim = Math.round(rad * 0.35);

    for (let r = 0; r < N; r++) {
      for (let c = 0; c < N; c++) {
        const cx = box.x0 + (c + 0.5) * cw;
        const cy = box.y0 + (r + 0.5) * ch;

        const inVivid = [];
        const outVivid = [];
        let inWhite = 0, outWhite = 0;
        let inTot = 0, outTot = 0;
        const outQuadC = [0, 0, 0, 0];
        const outQuadW = [0, 0, 0, 0];
        const outQuadT = [0, 0, 0, 0];
        const inQuadW = [0, 0, 0, 0];
        const inQuadT = [0, 0, 0, 0];

        for (let dy = -lim; dy <= lim; dy += step) {
          for (let dx = -lim; dx <= lim; dx += step) {
            const d = Math.hypot(dx, dy) / rad;
            const q = (dx >= 0 ? 1 : 0) + (dy >= 0 ? 2 : 0);
            if (d <= 0.14) {
              inTot++;
              inQuadT[q]++;
              const rgb = getPx(cx + dx, cy + dy);
              if (isVividBallPixel(rgb)) inVivid.push(rgb);
              else if (isWhiteBallPixel(rgb)) { inWhite++; inQuadW[q]++; }
            } else if (d >= 0.24 && d <= 0.34) {
              outTot++;
              outQuadT[q]++;
              const rgb = getPx(cx + dx, cy + dy);
              if (isVividBallPixel(rgb)) { outVivid.push(rgb); outQuadC[q]++; }
              else if (isWhiteBallPixel(rgb)) { outWhite++; outQuadW[q]++; }
            }
          }
        }

        const inRatio = inTot ? inVivid.length / inTot : 0;
        const inWhiteRatio = inTot ? inWhite / inTot : 0;
        const outRatio = outTot ? outVivid.length / outTot : 0;
        const outWhiteRatio = outTot ? outWhite / outTot : 0;
        const outAnyRatio = outRatio + outWhiteRatio;

        let outColorQuads = 0;
        let outWhiteQuads = 0;
        let inWhiteQuads = 0;
        for (let q = 0; q < 4; q++) {
          if (outQuadT[q] && outQuadC[q] / outQuadT[q] >= 0.35) outColorQuads++;
          if (outQuadT[q] && outQuadW[q] / outQuadT[q] >= 0.35) outWhiteQuads++;
          if (inQuadT[q] && inQuadW[q] / inQuadT[q] >= 0.35) inWhiteQuads++;
        }
        const centerPx = getPx(cx, cy);
        const centerBright = Math.min(centerPx[0], centerPx[1], centerPx[2]) >= 100;

        // 1. Big colored ball (fills outer ring >= 50% across >= 3 quadrants)
        if (outRatio >= 0.50 && outColorQuads >= 3) {
          const medRgb = [
            median(outVivid.map((p) => p[0])),
            median(outVivid.map((p) => p[1])),
            median(outVivid.map((p) => p[2]))
          ];
          bigGrid[r][c] = classifyColor(medRgb);
          bigCount++;
        }
        // 2. Big WHITE ball (circularly balanced bright white in inner disk + >=3 outer quadrants; rejects cursors & pause ||)
        else if (outWhiteRatio >= 0.50 && outRatio < 0.25 && outWhiteQuads >= 3 && inWhiteRatio >= 0.50 && centerBright) {
          bigGrid[r][c] = 'W';
          bigCount++;
        }
        // 3. Small colored preview ball (strictly confined to inner disk, empty outer ring — upcoming spawn, NOT movable!)
        else if (inRatio >= 0.36 && outAnyRatio < 0.28) {
          const medRgb = [
            median(inVivid.map((p) => p[0])),
            median(inVivid.map((p) => p[1])),
            median(inVivid.map((p) => p[2]))
          ];
          smallGrid[r][c] = classifyColor(medRgb);
          smallCount++;
        }
        // 4. Small WHITE preview ball (all 4 inner quadrants bright white, empty outer ring — rejects asymmetric mouse cursors!)
        else if (inWhiteRatio >= 0.48 && inRatio < 0.18 && outAnyRatio < 0.22 && inWhiteQuads === 4 && centerBright) {
          smallGrid[r][c] = 'W';
          smallCount++;
        }
      }
    }

    const warnings = [];
    if (bigCount === 0) {
      warnings.push('Không phát hiện được bóng lớn nào trên bàn cờ. Hãy thử ảnh rõ nét hơn.');
    }

    return {
      ok: bigCount > 0,
      gridSize: N,
      box: { ...box, cw, ch },
      bigGrid,
      smallGrid,
      bigCount,
      smallCount,
      warnings
    };
  }

  return {
    COLORS,
    analyzeLine98Image,
    classifyColor
  };
});
