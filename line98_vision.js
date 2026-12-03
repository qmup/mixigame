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
    R: { id: 'R', name: 'Đỏ', hex: '#ef4444', symbol: '■' },
    O: { id: 'O', name: 'Cam', hex: '#f97316', symbol: '×' },
    Y: { id: 'Y', name: 'Vàng', hex: '#facc15', symbol: '+' },
    G: { id: 'G', name: 'Xanh lá', hex: '#22c55e', symbol: '△' },
    C: { id: 'C', name: 'Xanh ngọc', hex: '#06b6d4', symbol: '★' },
    B: { id: 'B', name: 'Xanh dương', hex: '#2563eb', symbol: '◇' },
    P: { id: 'P', name: 'Tím', hex: '#a855f7', symbol: 'o' },
    K: { id: 'K', name: 'Hồng', hex: '#ec4899', symbol: '♥' }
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
    const [h] = rgbToHsl(rgb[0], rgb[1], rgb[2]);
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

    // Detect cyan/blue frame & grid lines
    const xLine = new Int32Array(w);
    const yLine = new Int32Array(h);
    for (let y = 0; y < h; y += 2) {
      const ro = y * w * 4;
      for (let x = 0; x < w; x += 2) {
        const p = ro + x * 4;
        const r = data[p], g = data[p + 1], b = data[p + 2];
        if (b > 88 && g > 50 && (b - r) > 20) {
          xLine[x] += 2;
          yLine[y] += 2;
        }
      }
    }

    function extractRuns(arr, thr) {
      const out = [];
      for (let i = 0; i < arr.length; i++) {
        if (arr[i] <= thr) continue;
        if (out.length && i <= out[out.length - 1][1] + 6) {
          out[out.length - 1][1] = i;
        } else {
          out.push([i, i]);
        }
      }
      return out.map(([a, b]) => (a + b) / 2);
    }

    const xs = extractRuns(xLine, h * 0.42);
    const ys = extractRuns(yLine, w * 0.42);
    const lefts = xs.filter((x) => x < w * 0.38);
    const rights = xs.filter((x) => x > w * 0.62);
    const tops = ys.filter((y) => y < h * 0.38);
    const bots = ys.filter((y) => y > h * 0.62);

    if (!lefts.length) lefts.push(w * 0.01);
    if (!rights.length) rights.push(w * 0.99);
    if (!tops.length) tops.push(h * 0.01);
    if (!bots.length) bots.push(h * 0.99);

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
    const minSide = Math.min(w, h) * 0.45;

    for (const x0 of lefts) {
      for (const x1 of rights) {
        const bw = x1 - x0;
        if (bw < minSide) continue;
        for (const y0 of tops) {
          for (const y1 of bots) {
            const bh = y1 - y0;
            if (bh < minSide) continue;
            const sqErr = Math.abs(bw - bh) / Math.max(bw, bh);
            if (sqErr > 0.045) continue;
            const chSc = checkerScore(x0, y0, x1, y1);
            const sc = chSc * 5.0 - sqErr * 80.0 + (bw / Math.max(w, h)) * 25.0;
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
      // Reject dark board bg and grayscale overlays (pause icon ||, mouse cursor!)
      if (mx < 115) return false;
      if (mx - mn < 46) return false;
      const distBg = Math.hypot(r - bgMed[0], g - bgMed[1], b - bgMed[2]);
      if (distBg < 66) return false;
      return true;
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
        let inTot = 0, outTot = 0;

        for (let dy = -lim; dy <= lim; dy += step) {
          for (let dx = -lim; dx <= lim; dx += step) {
            const d = Math.hypot(dx, dy) / rad;
            if (d <= 0.13) {
              inTot++;
              const rgb = getPx(cx + dx, cy + dy);
              if (isVividBallPixel(rgb)) inVivid.push(rgb);
            } else if (d >= 0.22 && d <= 0.34) {
              outTot++;
              const rgb = getPx(cx + dx, cy + dy);
              if (isVividBallPixel(rgb)) outVivid.push(rgb);
            }
          }
        }

        const inRatio = inTot ? inVivid.length / inTot : 0;
        const outRatio = outTot ? outVivid.length / outTot : 0;

        if (outRatio >= 0.52) {
          const medRgb = [
            median(outVivid.map((p) => p[0])),
            median(outVivid.map((p) => p[1])),
            median(outVivid.map((p) => p[2]))
          ];
          bigGrid[r][c] = classifyColor(medRgb);
          bigCount++;
        } else if (inRatio >= 0.38 && outRatio < 0.35) {
          const medRgb = [
            median(inVivid.map((p) => p[0])),
            median(inVivid.map((p) => p[1])),
            median(inVivid.map((p) => p[2]))
          ];
          smallGrid[r][c] = classifyColor(medRgb);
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
