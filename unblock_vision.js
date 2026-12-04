/**
 * unblock_vision.js - Automatic Unblock Matrix (Rush Hour) Board & Block Detector
 * Detects outer glowing square frame, N×N grid cells, per-edge neon borders,
 * connected horizontal/vertical blocks, block colors, and the glowing red/orange target block.
 * Works in Browser (Canvas ImageData) and Node.js. Zero external dependencies.
 */

(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.UnblockVision = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function rgbToHex(r, g, b) {
    const h = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
    return '#' + h(r) + h(g) + h(b);
  }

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

  function colorNameVi(rgb, isTarget) {
    if (isTarget) return 'Đỏ (Mục tiêu)';
    const [h, s, l] = rgbToHsl(rgb[0], rgb[1], rgb[2]);
    if (s < 18) return l > 65 ? 'Trắng' : 'Xám';
    if (h < 18 || h >= 342) return 'Đỏ';
    if (h < 42) return 'Cam';
    if (h < 68) return 'Vàng';
    if (h < 155) return 'Xanh lá';
    if (h < 190) return 'Xanh ngọc';
    if (h < 228) return 'Xanh dương';
    if (h < 285) return 'Tím';
    return 'Hồng';
  }

  function detectBoardFrame(data, w, h) {
    // Detect the glowing square board frame via two-sided bright line-ridge projection
    // and 4-edge square scoring. Ignores outer window borders, top HUD bars, and white/dark browser margins.
    const minDim = Math.min(w, h);
    const maxC = new Uint8Array(w * h);
    for (let i = 0, p = 0; i < maxC.length; i++, p += 4) {
      const r = data[p], g = data[p + 1], b = data[p + 2];
      maxC[i] = r > g ? (r > b ? r : b) : (g > b ? g : b);
    }

    const xLine = new Int32Array(w);
    const yLine = new Int32Array(h);
    const xStrong = new Int32Array(w);
    const yStrong = new Int32Array(h);
    const gap = Math.max(4, Math.round(minDim * 0.008));

    for (let y = 0; y < h; y++) {
      const rowOff = y * w;
      for (let x = 0; x < w; x++) {
        const v = maxC[rowOff + x];
        if (v <= 85) continue;

        // Vertical line ridge: brighter than BOTH sides when in-bounds (rejects flat white/bright margins)
        const hasL = x >= gap, hasR = x + gap < w;
        const dl = hasL ? (v - maxC[rowOff + x - gap]) : 999;
        const dr = hasR ? (v - maxC[rowOff + x + gap]) : 999;
        const ridgeH = hasL && hasR ? (dl < dr ? dl : dr) : (hasL ? dl : dr);
        if (ridgeH > 20) {
          xLine[x]++;
          if (v > 115 && ridgeH > 40) xStrong[x]++;
        }

        // Horizontal line ridge
        const hasT = y >= gap, hasB = y + gap < h;
        const dt = hasT ? (v - maxC[(y - gap) * w + x]) : 999;
        const db = hasB ? (v - maxC[(y + gap) * w + x]) : 999;
        const ridgeV = hasT && hasB ? (dt < db ? dt : db) : (hasT ? dt : db);
        if (ridgeV > 20) {
          yLine[y]++;
          if (v > 115 && ridgeV > 40) yStrong[y]++;
        }
      }
    }

    function extractLinePeaks(arr, minCount, mergeGap) {
      const runs = [];
      for (let i = 0; i < arr.length; i++) {
        if (arr[i] < minCount) continue;
        if (runs.length && i <= runs[runs.length - 1].end + mergeGap) {
          const cur = runs[runs.length - 1];
          cur.end = i;
          if (arr[i] > cur.peakVal) {
            cur.peakVal = arr[i];
            cur.peakIdx = i;
          }
        } else {
          runs.push({ start: i, end: i, peakIdx: i, peakVal: arr[i] });
        }
      }
      return runs.map((r) => r.peakIdx);
    }

    const mergeGap = Math.max(4, Math.round(minDim * 0.008));
    function dedupPeaks(vals, scoreArr) {
      const sorted = Array.from(vals).sort((a, b) => a - b);
      const out = [];
      for (const v of sorted) {
        if (out.length && v - out[out.length - 1] <= mergeGap) {
          if (scoreArr[v] > scoreArr[out[out.length - 1]]) out[out.length - 1] = v;
        } else {
          out.push(v);
        }
      }
      return out;
    }

    const xSet = new Set([
      ...extractLinePeaks(xStrong, Math.round(minDim * 0.18), mergeGap),
      ...extractLinePeaks(xLine, Math.round(minDim * 0.22), mergeGap)
    ]);
    const ySet = new Set([
      ...extractLinePeaks(yStrong, Math.round(minDim * 0.18), mergeGap),
      ...extractLinePeaks(yLine, Math.round(minDim * 0.22), mergeGap)
    ]);

    let candX = dedupPeaks(xSet, xStrong);
    let candY = dedupPeaks(ySet, yStrong);
    if (candX.length > 28) {
      candX = candX
        .sort((a, b) => (xStrong[b] * 2 + xLine[b]) - (xStrong[a] * 2 + xLine[a]))
        .slice(0, 28)
        .sort((a, b) => a - b);
    }
    if (candY.length > 28) {
      candY = candY
        .sort((a, b) => (yStrong[b] * 2 + yLine[b]) - (yStrong[a] * 2 + yLine[a]))
        .slice(0, 28)
        .sort((a, b) => a - b);
    }

    const maxRgbAt = (x, y) => {
      const cx = Math.max(0, Math.min(w - 1, Math.round(x)));
      const cy = Math.max(0, Math.min(h - 1, Math.round(y)));
      return maxC[cy * w + cx];
    };

    function evalEdge(fixed, a, b, isVertical, inSign) {
      const span = b - a;
      const M = 44;
      const vals = [];
      const ridgeVals = [];
      let cnt90 = 0, cnt120 = 0;
      const inset = Math.max(4, Math.round(span * 0.012));

      for (let i = 0; i < M; i++) {
        const t = 0.03 + 0.94 * (i / (M - 1));
        const pos = a + t * span;
        let bestV = 0;
        for (let d = -2; d <= 2; d++) {
          const v = isVertical ? maxRgbAt(fixed + d, pos) : maxRgbAt(pos, fixed + d);
          if (v > bestV) bestV = v;
        }
        const inCoord = fixed + inSign * inset;
        const outCoord = fixed - inSign * inset;
        const vIn = isVertical ? maxRgbAt(inCoord, pos) : maxRgbAt(pos, inCoord);
        const outInBounds = isVertical ? (outCoord >= 0 && outCoord < w) : (outCoord >= 0 && outCoord < h);
        const vOut = outInBounds ? (isVertical ? maxRgbAt(outCoord, pos) : maxRgbAt(pos, outCoord)) : vIn;

        const rIn = Math.max(0, bestV - vIn);
        const rOut = Math.max(0, bestV - vOut);
        const ridge = rIn < rOut ? rIn : rOut;

        vals.push(bestV);
        ridgeVals.push(ridge);
        if (bestV > 85 && ridge > 18) cnt90++;
        if (bestV > 115 && ridge > 38) cnt120++;
      }
      vals.sort((x, y) => x - y);
      ridgeVals.sort((x, y) => x - y);
      // Average top 82% so the EXIT gate gap (~1/6 of right edge) never penalizes the true board border
      const startIdx = Math.floor(M * 0.18);
      let sumV = 0, sumR = 0;
      for (let i = startIdx; i < M; i++) {
        sumV += vals[i];
        sumR += ridgeVals[i];
      }
      const cnt = M - startIdx;
      return {
        cov90: cnt90 / M,
        cov120: cnt120 / M,
        topMeanV: sumV / cnt,
        topRidge: sumR / cnt
      };
    }

    const minSide = minDim * 0.25;
    let best = null;
    let bestScore = -1e9;

    for (let i = 0; i < candX.length; i++) {
      for (let j = i + 1; j < candX.length; j++) {
        const x0 = candX[i], x1 = candX[j];
        const bw = x1 - x0;
        if (bw < minSide) continue;

        for (let k = 0; k < candY.length; k++) {
          for (let l = k + 1; l < candY.length; l++) {
            const y0 = candY[k], y1 = candY[l];
            const bh = y1 - y0;
            if (bh < minSide) continue;
            const sqErr = Math.abs(bw - bh) / Math.max(bw, bh);
            if (sqErr > 0.12) continue;

            const eL = evalEdge(x0, y0, y1, true, +1);
            const eR = evalEdge(x1, y0, y1, true, -1);
            const eT = evalEdge(y0, x0, x1, false, +1);
            const eB = evalEdge(y1, x0, x1, false, -1);

            if (eT.cov90 < 0.78 || eB.cov90 < 0.78 || eL.cov90 < 0.78 || eR.cov90 < 0.62) continue;

            const avgV = (eT.topMeanV + eB.topMeanV + eL.topMeanV + eR.topMeanV) / 4;
            const avgRidge = (eT.topRidge + eB.topRidge + eL.topRidge + eR.topRidge) / 4;
            const avgStrong = (eT.cov120 + eB.cov120 + eL.cov120 + Math.min(1, eR.cov120 / 0.80)) / 4;
            const avgCov = (eT.cov90 + eB.cov90 + eL.cov90 + Math.min(1, eR.cov90 / 0.80)) / 4;
            const sizeRatio = ((bw + bh) * 0.5) / minDim;

            const score =
              avgStrong * 120 +
              avgRidge * 1.4 +
              avgV * 0.45 +
              avgCov * 60 +
              sizeRatio * 25 -
              sqErr * 650;

            if (score > bestScore) {
              bestScore = score;
              best = { bx0: x0, by0: y0, bx1: x1, by1: y1, bw, bh, frameDetected: true };
            }
          }
        }
      }
    }

    if (best) return best;

    // Fallback 1: Simple bright projection (for atypical non-ridge themes)
    const xBright = new Int32Array(w);
    const yBright = new Int32Array(h);
    for (let y = 0; y < h; y++) {
      const rowOff = y * w;
      for (let x = 0; x < w; x++) {
        if (maxC[rowOff + x] > 90) { xBright[x]++; yBright[y]++; }
      }
    }
    for (const frac of [0.42, 0.30, 0.22]) {
      let bx0 = -1, bx1 = -1, by0 = -1, by1 = -1;
      for (let x = 0; x < w; x++) if (xBright[x] > h * frac) { bx0 = x; break; }
      for (let x = w - 1; x >= 0; x--) if (xBright[x] > h * frac) { bx1 = x; break; }
      for (let y = 0; y < h; y++) if (yBright[y] > w * frac) { by0 = y; break; }
      for (let y = h - 1; y >= 0; y--) if (yBright[y] > w * frac) { by1 = y; break; }

      if (bx0 >= 0 && bx1 - bx0 > w * 0.35 && by0 >= 0 && by1 - by0 > h * 0.35) {
        const bw = bx1 - bx0;
        const bh = by1 - by0;
        const ratio = Math.max(bw, bh) / Math.min(bw, bh);
        if (ratio <= 1.18) {
          return { bx0, by0, bx1, by1, bw, bh, frameDetected: false };
        }
      }
    }

    // Fallback 2: centered square covering most of the image
    const side = minDim * 0.88;
    const bx0 = Math.round((w - side) / 2);
    const by0 = Math.round((h - side) / 2);
    return { bx0, by0, bx1: Math.round(bx0 + side), by1: Math.round(by0 + side), bw: side, bh: side, frameDetected: false };
  }

  function analyzeUnblockImage(imageData, options = {}) {
    const N = options.gridSize || 6;
    const w = imageData.width;
    const h = imageData.height;
    const data = imageData.data;

    const frame = detectBoardFrame(data, w, h);
    const padX = frame.bw * 0.012;
    const padY = frame.bh * 0.012;
    const gx0 = frame.bx0 + padX;
    const gx1 = frame.bx1 - padX;
    const gy0 = frame.by0 + padY;
    const gy1 = frame.by1 - padY;
    const cw = (gx1 - gx0) / N;
    const ch = (gy1 - gy0) / N;

    const getPx = (x, y) => {
      const cx = Math.max(0, Math.min(w - 1, Math.round(x)));
      const cy = Math.max(0, Math.min(h - 1, Math.round(y)));
      const p = (cy * w + cx) * 4;
      return [data[p], data[p + 1], data[p + 2]];
    };

    // Measure median peak neon border brightness along each of the 4 edges of cell (r, c)
    const probes = [0.30, 0.40, 0.50, 0.60, 0.70];
    const scanDepth = Math.max(4, Math.round(Math.min(cw, ch) * 0.16));

    function edgeStrength(r, c, side) {
      const cx0 = gx0 + c * cw;
      const cy0 = gy0 + r * ch;
      const vals = [];
      const bestRgbPerProbe = [];

      for (let pi = 0; pi < probes.length; pi++) {
        const t = probes[pi];
        let colMax = 0;
        let colRgb = [0, 0, 0];
        for (let d = 0; d < scanDepth; d++) {
          let x, y;
          if (side === 'T') { x = cx0 + t * cw; y = cy0 + d; }
          else if (side === 'B') { x = cx0 + t * cw; y = cy0 + ch - 1 - d; }
          else if (side === 'L') { x = cx0 + d; y = cy0 + t * ch; }
          else { x = cx0 + cw - 1 - d; y = cy0 + t * ch; }
          const rgb = getPx(x, y);
          const v = Math.max(rgb[0], rgb[1], rgb[2]);
          if (v > colMax) { colMax = v; colRgb = rgb; }
        }
        vals.push({ v: colMax, rgb: colRgb });
      }
      vals.sort((a, b) => a.v - b.v);
      return vals[vals.length >> 1]; // median across 5 probes (immune to cursor!)
    }

    function cellInteriorMean(r, c) {
      const cx0 = gx0 + c * cw;
      const cy0 = gy0 + r * ch;
      let rs = 0, gs = 0, bs = 0, cnt = 0;
      for (const fy of [0.28, 0.42, 0.58, 0.72]) {
        for (const fx of [0.28, 0.42, 0.58, 0.72]) {
          const rgb = getPx(cx0 + fx * cw, cy0 + fy * ch);
          rs += rgb[0]; gs += rgb[1]; bs += rgb[2]; cnt++;
        }
      }
      return [rs / cnt, gs / cnt, bs / cnt];
    }

    // Collect edge stats across entire grid to pick an adaptive threshold cleanly
    const cellEdges = Array.from({ length: N }, () => new Array(N));
    const cellInner = Array.from({ length: N }, () => new Array(N));
    const allVals = [];

    for (let r = 0; r < N; r++) {
      for (let c = 0; c < N; c++) {
        const e = {
          T: edgeStrength(r, c, 'T'),
          R: edgeStrength(r, c, 'R'),
          B: edgeStrength(r, c, 'B'),
          L: edgeStrength(r, c, 'L')
        };
        cellEdges[r][c] = e;
        cellInner[r][c] = cellInteriorMean(r, c);
        allVals.push(e.T.v, e.R.v, e.B.v, e.L.v);
      }
    }

    // Compute Otsu / largest-gap threshold between low (empty/interior ~40-75) and high (neon border ~140-255)
    allVals.sort((a, b) => a - b);
    let wallThresh = 105;
    let bestGap = 0;
    for (let i = 1; i < allVals.length; i++) {
      const lo = allVals[i - 1], hi = allVals[i];
      if (lo >= 50 && hi <= 220 && hi - lo > bestGap) {
        bestGap = hi - lo;
        wallThresh = (lo + hi) / 2;
      }
    }
    wallThresh = Math.max(85, Math.min(145, wallThresh));

    // Identify target cells (bright warm red/orange glowing interior) and occupied cells
    const isTargetCell = Array.from({ length: N }, () => new Array(N).fill(false));
    const isOccCell = Array.from({ length: N }, () => new Array(N).fill(false));

    for (let r = 0; r < N; r++) {
      for (let c = 0; c < N; c++) {
        const [ir, ig, ib] = cellInner[r][c];
        const e = cellEdges[r][c];
        const targetLike = (ir > 155 && ir - ib > 65);
        isTargetCell[r][c] = targetLike;
        const wallCount =
          (e.T.v > wallThresh ? 1 : 0) +
          (e.R.v > wallThresh ? 1 : 0) +
          (e.B.v > wallThresh ? 1 : 0) +
          (e.L.v > wallThresh ? 1 : 0);
        isOccCell[r][c] = targetLike || wallCount >= 2;
      }
    }

    // Group connected occupied cells into blocks!
    // Two adjacent occupied cells belong to the SAME block iff:
    //   - Both are target cells (merged into the single red target block), OR
    //   - Neither is a target cell AND BOTH facing edges are OPEN (below wallThresh)!
    const visited = Array.from({ length: N }, () => new Array(N).fill(false));
    const rawBlocks = [];
    const warnings = [];

    for (let r = 0; r < N; r++) {
      for (let c = 0; c < N; c++) {
        if (!isOccCell[r][c] || visited[r][c]) continue;
        const queue = [[r, c]];
        visited[r][c] = true;
        const cells = [];

        while (queue.length) {
          const [cr, cc] = queue.shift();
          cells.push([cr, cc]);
          const tA = isTargetCell[cr][cc];

          // Check 4 neighbors
          const dirs = [
            [0, 1, 'R', 'L'],
            [0, -1, 'L', 'R'],
            [1, 0, 'B', 'T'],
            [-1, 0, 'T', 'B']
          ];
          for (const [dr, dc, sA, sB] of dirs) {
            const nr = cr + dr, nc = cc + dc;
            if (nr < 0 || nr >= N || nc < 0 || nc >= N) continue;
            if (!isOccCell[nr][nc] || visited[nr][nc]) continue;
            const tB = isTargetCell[nr][nc];
            if (tA !== tB) continue; // never merge target with normal block

            let connected = false;
            if (tA && tB) {
              connected = true;
            } else {
              const wA = cellEdges[cr][cc][sA].v > wallThresh;
              const wB = cellEdges[nr][nc][sB].v > wallThresh;
              connected = (!wA && !wB);
            }
            if (connected) {
              visited[nr][nc] = true;
              queue.push([nr, nc]);
            }
          }
        }

        const rs = cells.map((p) => p[0]);
        const cs = cells.map((p) => p[1]);
        const minR = Math.min(...rs), maxR = Math.max(...rs);
        const minC = Math.min(...cs), maxC = Math.max(...cs);
        const spanR = maxR - minR + 1;
        const spanC = maxC - minC + 1;
        const isTarget = isTargetCell[r][c];

        if ((spanR > 1 && spanC > 1) || cells.length < 2) {
          warnings.push(`Khối tại (${minR + 1},${minC + 1}) có hình dạng bất thường (${spanR}×${spanC}). Hãy kiểm tra hoặc chỉnh thủ công.`);
        }

        const orient = spanC >= spanR ? 'H' : 'V';
        const length = orient === 'H' ? spanC : spanR;

        // Sample representative border color for clean visualization
        let borderRgb = [56, 189, 248];
        if (isTarget) {
          borderRgb = [255, 75, 92];
        } else {
          const borderSamples = [];
          for (const [cr, cc] of cells) {
            for (const s of ['T', 'R', 'B', 'L']) {
              if (cellEdges[cr][cc][s].v > wallThresh) {
                borderSamples.push(cellEdges[cr][cc][s].rgb);
              }
            }
          }
          if (borderSamples.length) {
            const avg = [0, 1, 2].map((k) =>
              Math.round(borderSamples.reduce((acc, c_) => acc + c_[k], 0) / borderSamples.length)
            );
            borderRgb = avg;
          }
        }

        rawBlocks.push({
          isTarget,
          orient,
          r: minR,
          c: minC,
          length,
          rgb: borderRgb,
          hex: rgbToHex(borderRgb[0], borderRgb[1], borderRgb[2]),
          colorName: colorNameVi(borderRgb, isTarget)
        });
      }
    }

    // Order blocks: Target block FIRST (id=0, label='T'), then remaining blocks top-to-bottom, left-to-right (label='1'..'K')
    rawBlocks.sort((a, b) => {
      if (a.isTarget !== b.isTarget) return a.isTarget ? -1 : 1;
      if (a.r !== b.r) return a.r - b.r;
      return a.c - b.c;
    });

    const blocks = rawBlocks.map((b, idx) => ({
      id: idx,
      label: b.isTarget ? 'T' : String(idx),
      ...b
    }));

    const targetIdx = blocks.findIndex((b) => b.isTarget);
    if (targetIdx === -1) {
      warnings.push('Không phát hiện được khối mục tiêu màu đỏ/cam! Hãy chọn khối mục tiêu thủ công.');
    }

    return {
      ok: blocks.length >= 1,
      gridSize: N,
      frame: { ...frame, gx0, gy0, gx1, gy1, cw, ch },
      wallThresh: Math.round(wallThresh),
      blocks,
      warnings
    };
  }

  return {
    analyzeUnblockImage,
    colorNameVi
  };
});
