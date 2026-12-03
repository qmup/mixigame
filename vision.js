/**
 * vision.js - Automatic Water Sort Puzzle Tube & Color Detector
 * Works in both Browser (Canvas ImageData) and Node.js (raw RGBA buffer).
 * Zero external dependencies.
 */

(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.WaterSortVision = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // --- Color Space Utilities (sRGB -> CIELAB, HSL, Vietnamese naming) ---

  function rgbToLab(r, g, b) {
    let sr = r / 255, sg = g / 255, sb = b / 255;
    sr = sr > 0.04045 ? Math.pow((sr + 0.055) / 1.055, 2.4) : sr / 12.92;
    sg = sg > 0.04045 ? Math.pow((sg + 0.055) / 1.055, 2.4) : sg / 12.92;
    sb = sb > 0.04045 ? Math.pow((sb + 0.055) / 1.055, 2.4) : sb / 12.92;

    const x = (sr * 0.4124564 + sg * 0.3575761 + sb * 0.1804375) / 0.95047;
    const y = (sr * 0.2126729 + sg * 0.7151522 + sb * 0.0721750) / 1.00000;
    const z = (sr * 0.0193339 + sg * 0.1191920 + sb * 0.9503041) / 1.08883;

    const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
    const fx = f(x), fy = f(y), fz = f(z);
    return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
  }

  function labDist(a, b) {
    const dL = a[0] - b[0];
    const da = a[1] - b[1];
    const db = a[2] - b[2];
    return Math.sqrt(dL * dL + da * da + db * db);
  }

  function rgbDist(a, b) {
    const dr = a[0] - b[0];
    const dg = a[1] - b[1];
    const db = a[2] - b[2];
    return Math.sqrt(dr * dr + dg * dg + db * db);
  }

  function rgbToHsl(r, g, b) {
    const rn = r / 255, gn = g / 255, bn = b / 255;
    const max = Math.max(rn, gn, bn);
    const min = Math.min(rn, gn, bn);
    const l = (max + min) / 2;
    let h = 0, s = 0;
    if (max !== min) {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      switch (max) {
        case rn: h = ((gn - bn) / d + (gn < bn ? 6 : 0)) * 60; break;
        case gn: h = ((bn - rn) / d + 2) * 60; break;
        case bn: h = ((rn - gn) / d + 4) * 60; break;
      }
    }
    return [h, s * 100, l * 100];
  }

  function rgbToHex(r, g, b) {
    const to2 = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
    return '#' + to2(r) + to2(g) + to2(b);
  }

  function suggestColorName(rgb) {
    const [r, g, b] = rgb;
    const [h, s, l] = rgbToHsl(r, g, b);
    const spread = Math.max(r, g, b) - Math.min(r, g, b);
    if ((l >= 74 && s <= 38) || (Math.min(r, g, b) >= 180 && spread <= 40)) return 'Trắng';
    if (l <= 14) return 'Đen';
    if (s < 16) return l > 58 ? 'Xám nhạt' : 'Xám';

    if (h < 13 || h >= 345) {
      if (l > 68) return 'Hồng nhạt';
      if (l < 32) return 'Đỏ đậm';
      return 'Đỏ';
    }
    if (h < 42) {
      if (l < 30) return 'Nâu';
      return 'Cam';
    }
    if (h < 68) return 'Vàng';
    if (h < 112) return 'Xanh nõn chuối';
    if (h < 165) {
      return l < 24 ? 'Xanh rêu' : 'Xanh lá đậm';
    }
    if (h < 200) return 'Xanh ngọc';
    if (h < 250) {
      return l < 32 ? 'Xanh navy' : 'Xanh dương';
    }
    if (h < 295) return 'Tím';
    return 'Hồng';
  }

  function makeUniqueNames(palette) {
    const counts = {};
    for (const item of palette) {
      counts[item.name] = (counts[item.name] || 0) + 1;
    }
    const seen = {};
    for (const item of palette) {
      if (counts[item.name] > 1) {
        seen[item.name] = (seen[item.name] || 0) + 1;
        item.name = `${item.name} ${seen[item.name]}`;
      }
    }
    return palette;
  }

  function median(arr) {
    if (!arr.length) return 0;
    const s = arr.slice().sort((a, b) => a - b);
    const mid = s.length >> 1;
    return s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2);
  }

  // --- Image Downsampling & Background Estimation ---

  function getPx(data, width, x, y) {
    const idx = (y * width + x) * 4;
    return [data[idx], data[idx + 1], data[idx + 2]];
  }

  // Solve small symmetric linear system Ax = b via Gaussian elimination with partial pivoting
  function solveLinear(A, b) {
    const n = b.length;
    const M = A.map((row, i) => row.concat([b[i]]));
    for (let col = 0; col < n; col++) {
      let pivot = col;
      for (let r = col + 1; r < n; r++) {
        if (Math.abs(M[r][col]) > Math.abs(M[pivot][col])) pivot = r;
      }
      if (Math.abs(M[pivot][col]) < 1e-10) return null;
      if (pivot !== col) {
        const tmp = M[col]; M[col] = M[pivot]; M[pivot] = tmp;
      }
      const div = M[col][col];
      for (let j = col; j <= n; j++) M[col][j] /= div;
      for (let r = 0; r < n; r++) {
        if (r === col) continue;
        const factor = M[r][col];
        for (let j = col; j <= n; j++) M[r][j] -= factor * M[col][j];
      }
    }
    return M.map((row) => row[n]);
  }

  function fitQuadraticBg(samples, w, h) {
    // Fit f(u, v) = c0 + c1*u + c2*v + c3*u^2 + c4*v^2 where u, v in [-1, 1]
    // Handles flat backgrounds, linear gradients, AND radial vignettes cleanly!
    const K = 5;
    const AtA = Array.from({ length: K }, () => new Array(K).fill(0));
    const AtR = new Array(K).fill(0);
    const AtG = new Array(K).fill(0);
    const AtB = new Array(K).fill(0);

    for (let s = 0; s < samples.length; s++) {
      const { x, y, r, g, b } = samples[s];
      const u = (2 * x) / Math.max(1, w - 1) - 1;
      const v = (2 * y) / Math.max(1, h - 1) - 1;
      const phi = [1, u, v, u * u, v * v];
      for (let i = 0; i < K; i++) {
        const pi = phi[i];
        AtR[i] += pi * r;
        AtG[i] += pi * g;
        AtB[i] += pi * b;
        for (let j = i; j < K; j++) {
          AtA[i][j] += pi * phi[j];
        }
      }
    }
    for (let i = 0; i < K; i++) {
      AtA[i][i] += 1e-4; // tiny ridge regularization
      for (let j = 0; j < i; j++) AtA[i][j] = AtA[j][i];
    }

    const cR = solveLinear(AtA, AtR);
    const cG = solveLinear(AtA, AtG);
    const cB = solveLinear(AtA, AtB);
    if (!cR || !cG || !cB) return null;
    return { cR, cG, cB };
  }

  function evalQuadraticBg(model, x, y, w, h) {
    const u = (2 * x) / Math.max(1, w - 1) - 1;
    const v = (2 * y) / Math.max(1, h - 1) - 1;
    const u2 = u * u, v2 = v * v;
    const eval1 = (c) => Math.max(0, Math.min(255, c[0] + c[1] * u + c[2] * v + c[3] * u2 + c[4] * v2));
    return [eval1(model.cR), eval1(model.cG), eval1(model.cB)];
  }

  function estimateBackgroundModel(data, w, h) {
    // 1. Find dominant color bin on a coarse grid (background occupies majority of screen)
    const bins = new Map();
    const stepX = Math.max(1, Math.floor(w / 64));
    const stepY = Math.max(1, Math.floor(h / 64));
    const grid = [];

    for (let y = 0; y < h; y += stepY) {
      for (let x = 0; x < w; x += stepX) {
        const [r, g, b] = getPx(data, w, x, y);
        grid.push({ x, y, r, g, b });
        // Coarser 32-step bins so radial gradients stay in 1-2 dominant bins
        const key = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5);
        const entry = bins.get(key);
        if (entry) {
          entry.c++; entry.r += r; entry.g += g; entry.b += b;
        } else {
          bins.set(key, { c: 1, r, g, b });
        }
      }
    }

    let bestBin = null;
    for (const entry of bins.values()) {
      if (!bestBin || entry.c > bestBin.c) bestBin = entry;
    }
    const globalBg = [
      Math.round(bestBin.r / bestBin.c),
      Math.round(bestBin.g / bestBin.c),
      Math.round(bestBin.b / bestBin.c)
    ];

    // 2. Iteratively fit a smooth 2D quadratic background surface to background inliers
    let inliers = grid.filter((p) => rgbDist([p.r, p.g, p.b], globalBg) < 42);
    let model = inliers.length >= 20 ? fitQuadraticBg(inliers, w, h) : null;

    if (model) {
      for (let iter = 0; iter < 3; iter++) {
        const thresh = iter === 0 ? 22 : 14;
        const refined = grid.filter((p) => {
          const pred = evalQuadraticBg(model, p.x, p.y, w, h);
          return rgbDist([p.r, p.g, p.b], pred) < thresh;
        });
        if (refined.length < 20) break;
        const nextModel = fitQuadraticBg(refined, w, h);
        if (!nextModel) break;
        model = nextModel;
      }
    }

    // Measure background noise floor (90th percentile residual of background inliers)
    let bgNoise = 6;
    if (model) {
      const residuals = [];
      for (const p of grid) {
        const pred = evalQuadraticBg(model, p.x, p.y, w, h);
        const d = rgbDist([p.r, p.g, p.b], pred);
        if (d < 22) residuals.push(d);
      }
      if (residuals.length > 10) {
        residuals.sort((a, b) => a - b);
        bgNoise = residuals[Math.floor(residuals.length * 0.92)];
      }
    }

    const bgAt = (x, y) => (model ? evalQuadraticBg(model, x, y, w, h) : globalBg);
    return { bgAt, globalBg, bgNoise };
  }

  // --- Connected Component Tube Segmentation ---

  function detectTubeBoxes(imageData, options) {
    const origW = imageData.width;
    const origH = imageData.height;
    const origData = imageData.data;

    // Downsample to max dim ~480 for fast segmentation
    const scale = Math.min(1, 480 / Math.max(origW, origH));
    const w = Math.max(1, Math.round(origW * scale));
    const h = Math.max(1, Math.round(origH * scale));
    const ds = new Uint8ClampedArray(w * h * 4);

    for (let y = 0; y < h; y++) {
      const oy = Math.min(origH - 1, Math.floor(y / scale));
      for (let x = 0; x < w; x++) {
        const ox = Math.min(origW - 1, Math.floor(x / scale));
        const si = (oy * origW + ox) * 4;
        const di = (y * w + x) * 4;
        ds[di] = origData[si];
        ds[di + 1] = origData[si + 1];
        ds[di + 2] = origData[si + 2];
        ds[di + 3] = 255;
      }
    }

    const { bgAt, globalBg, bgNoise } = estimateBackgroundModel(ds, w, h);

    // Precompute per-pixel distance from smooth 2D background surface
    const bgDiff = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = getPx(ds, w, x, y);
        const bg = bgAt(x, y);
        bgDiff[y * w + x] = rgbDist(p, bg);
      }
    }

    // Adaptive thresholds based on background noise floor
    const baseT = Math.max(16, Math.min(34, Math.round(bgNoise * 2.8 + 8)));
    const thresholds = [baseT, Math.max(12, baseT - 7), baseT + 10];
    let bestBoxes = [];
    let bestMetaScore = -1;

    for (const thresh of thresholds) {
      const mask = new Uint8Array(w * h);
      for (let idx = 0; idx < w * h; idx++) {
        if (bgDiff[idx] > thresh) mask[idx] = 1;
      }

      // Small vertical morphological closing (radius 2) so cap/body/base stay connected
      const closed = new Uint8Array(w * h);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          let v = 0;
          for (let dy = -2; dy <= 2; dy++) {
            const ny = y + dy;
            if (ny >= 0 && ny < h && mask[ny * w + x]) { v = 1; break; }
          }
          closed[y * w + x] = v;
        }
      }
      const mask2 = new Uint8Array(w * h);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          let v = 1;
          for (let dy = -2; dy <= 2; dy++) {
            const ny = y + dy;
            if (ny < 0 || ny >= h || !closed[ny * w + x]) { v = 0; break; }
          }
          mask2[y * w + x] = v;
        }
      }

      // Connected components (4-connected BFS)
      const visited = new Uint8Array(w * h);
      const comps = [];
      const queue = new Int32Array(w * h);

      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const idx = y * w + x;
          if (!mask2[idx] || visited[idx]) continue;
          let head = 0, tail = 0;
          queue[tail++] = idx;
          visited[idx] = 1;
          let minX = x, maxX = x, minY = y, maxY = y, area = 0;

          while (head < tail) {
            const cur = queue[head++];
            const cy = (cur / w) | 0;
            const cx = cur - cy * w;
            area++;
            if (cx < minX) minX = cx;
            if (cx > maxX) maxX = cx;
            if (cy < minY) minY = cy;
            if (cy > maxY) maxY = cy;

            if (cx > 0 && mask2[cur - 1] && !visited[cur - 1]) { visited[cur - 1] = 1; queue[tail++] = cur - 1; }
            if (cx + 1 < w && mask2[cur + 1] && !visited[cur + 1]) { visited[cur + 1] = 1; queue[tail++] = cur + 1; }
            if (cy > 0 && mask2[cur - w] && !visited[cur - w]) { visited[cur - w] = 1; queue[tail++] = cur - w; }
            if (cy + 1 < h && mask2[cur + w] && !visited[cur + w]) { visited[cur + w] = 1; queue[tail++] = cur + w; }
          }

          const bw = maxX - minX + 1;
          const bh = maxY - minY + 1;
          const aspect = bh / bw;
          const fill = area / (bw * bh);

          // Tubes are vertical rectangles (aspect 1.4 .. 6.8), reasonably large
          if (
            bw >= w * 0.025 &&
            bw <= w * 0.25 &&
            bh >= h * 0.09 &&
            bh <= h * 0.70 &&
            aspect >= 1.4 &&
            aspect <= 6.8 &&
            fill >= 0.18
          ) {
            comps.push({ minX, maxX, minY, maxY, bw, bh, area, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 });
          }
        }
      }

      if (comps.length < 3) continue;

      // Find largest size-consistent cluster of tube candidates
      let bestCluster = [];
      let bestScore = -1;
      for (const ref of comps) {
        const group = comps.filter((c) => {
          const wr = c.bw / ref.bw;
          const hr = c.bh / ref.bh;
          return wr >= 0.76 && wr <= 1.28 && hr >= 0.80 && hr <= 1.24;
        });
        const score = group.length * 1000 + group.reduce((s, g) => s + g.bw * g.bh, 0) / (w * h);
        if (score > bestScore) {
          bestScore = score;
          bestCluster = group;
        }
      }

      if (bestScore > bestMetaScore) {
        bestMetaScore = bestScore;
        bestBoxes = bestCluster;
      }
    }

    // Refine tube width/height consistency and convert to original coordinates
    if (!bestBoxes.length) {
      return { boxes: [], globalBg };
    }

    const medH = median(bestBoxes.map((b) => b.bh));
    const medW = median(bestBoxes.map((b) => b.bw));

    // Group into rows by vertical center proximity
    const sortedY = bestBoxes.slice().sort((a, b) => a.cy - b.cy);
    const rows = [];
    for (const box of sortedY) {
      let placed = false;
      for (const row of rows) {
        const rowCy = row.reduce((s, r) => s + r.cy, 0) / row.length;
        if (Math.abs(box.cy - rowCy) < medH * 0.55) {
          row.push(box);
          placed = true;
          break;
        }
      }
      if (!placed) rows.push([box]);
    }

    // Sort rows top->bottom, tubes left->right within each row
    rows.sort((a, b) => a[0].cy - b[0].cy);
    const ordered = [];
    for (let rIdx = 0; rIdx < rows.length; rIdx++) {
      rows[rIdx].sort((a, b) => a.cx - b.cx);
      // Normalize row y-bounds so every tube in the same row shares crisp aligned y0/y1
      const rowMinY = median(rows[rIdx].map((b) => b.minY));
      const rowMaxY = median(rows[rIdx].map((b) => b.maxY));
      for (const b of rows[rIdx]) {
        // Also normalize width around box center if slightly wider due to protruding cap/cursor
        const halfW = Math.min(b.bw, medW * 1.05) / 2;
        const x0 = Math.max(0, Math.round((b.cx - halfW) / scale));
        const x1 = Math.min(origW - 1, Math.round((b.cx + halfW) / scale));
        const y0 = Math.max(0, Math.round(rowMinY / scale));
        const y1 = Math.min(origH - 1, Math.round(rowMaxY / scale));
        ordered.push({
          id: ordered.length + 1,
          row: rIdx,
          x0, y0, x1, y1,
          w: x1 - x0,
          h: y1 - y0
        });
      }
    }

    return { boxes: ordered, globalBg };
  }

  // --- Liquid Vertical Bounds & Layer Color Sampling ---

  function detectLiquidVerticalBounds(origData, origW, origH, boxes, globalBg) {
    // Measure normalized [topFrac, botFrac] where actual liquid lives inside the tube box
    // (excludes top cap/neck and bottom base/stand).
    const topFracs = [];
    const botFracs = [];

    for (const box of boxes) {
      const sampleX = Math.min(origW - 1, Math.round(box.x0 + box.w * 0.60));
      let firstBright = -1;
      let lastBright = -1;
      for (let y = box.y0; y <= box.y1; y++) {
        const [r, g, b] = getPx(origData, origW, sampleX, y);
        const [h, s, l] = rgbToHsl(r, g, b);
        const isLiquidLike = (s > 46 && l > 20 && l < 90) || (l > 76 && rgbDist([r, g, b], globalBg) > 95);
        if (isLiquidLike) {
          if (firstBright === -1) firstBright = y;
          lastBright = y;
        }
      }
      if (firstBright !== -1 && lastBright - firstBright > box.h * 0.55) {
        topFracs.push((firstBright - box.y0) / box.h);
        botFracs.push((lastBright - box.y0) / box.h);
      }
    }

    if (topFracs.length >= 1) {
      topFracs.sort((a, b) => a - b);
      botFracs.sort((a, b) => a - b);
      // Use minimum topFrac (partial mid-game tubes start lower than full tubes!), clamped to realistic cap margin
      const rawTop = topFracs[0];
      const t = (rawTop >= 0.03 && rawTop <= 0.22) ? rawTop : 0.10;
      const b = botFracs[botFracs.length >> 1];
      if (b - t >= 0.62 && b - t <= 0.96) {
        return { topFrac: t, botFrac: b };
      }
    }
    return { topFrac: 0.10, botFrac: 0.92 };
  }

  function sampleSlotColor(origData, origW, origH, box, topFrac, botFrac, slotFromBottom, capacity) {
    // slotFromBottom: 0 = bottom layer, capacity-1 = top layer
    const liqY0 = box.y0 + box.h * topFrac;
    const liqH = box.h * (botFrac - topFrac);
    const layerFromTop = capacity - 1 - slotFromBottom;
    const bandY0 = liqY0 + (layerFromTop / capacity) * liqH;
    const bandH = liqH / capacity;

    // Sample the vertical center 40% of the layer (avoids wavy meniscus & boundaries)
    const sy0 = Math.max(0, Math.round(bandY0 + bandH * 0.30));
    const sy1 = Math.min(origH - 1, Math.round(bandY0 + bandH * 0.70));

    // Sample clean right-interior strip [55%..80%] (avoids left glass glare & mouse cursors near center)
    // Also fallback-check left-interior [20%..45%] in case a cursor sits on the right side!
    function samplePatch(fx0, fx1) {
      const sx0 = Math.max(0, Math.round(box.x0 + box.w * fx0));
      const sx1 = Math.min(origW - 1, Math.round(box.x0 + box.w * fx1));
      const rs = [], gs = [], bs = [];
      const stepX = Math.max(1, Math.floor((sx1 - sx0) / 10));
      const stepY = Math.max(1, Math.floor((sy1 - sy0) / 8));
      for (let y = sy0; y <= sy1; y += stepY) {
        for (let x = sx0; x <= sx1; x += stepX) {
          const [r, g, b] = getPx(origData, origW, x, y);
          rs.push(r); gs.push(g); bs.push(b);
        }
      }
      const rgb = [median(rs), median(gs), median(bs)];
      // Measure spread (IQR-like average deviation from median) to detect cursor/glare contamination
      let dev = 0;
      for (let i = 0; i < rs.length; i++) {
        dev += Math.abs(rs[i] - rgb[0]) + Math.abs(gs[i] - rgb[1]) + Math.abs(bs[i] - rgb[2]);
      }
      const avgDev = rs.length ? dev / rs.length : 999;
      return { rgb, avgDev, sx0, sy0, sx1, sy1 };
    }

    const right = samplePatch(0.50, 0.72);
    const midRight = samplePatch(0.36, 0.56);
    const left = samplePatch(0.24, 0.42);

    // Prefer right strip (cleanest, avoids left glass highlight); if contaminated (e.g. cursor), pick cleanest patch
    let chosen = right;
    if (right.avgDev > 28 && midRight.avgDev < right.avgDev * 0.7) {
      chosen = midRight;
    } else if (right.avgDev > 35 && left.avgDev < right.avgDev * 0.6) {
      chosen = left;
    }
    return chosen;
  }

  function isEmptySlotColor(rgb, localBg) {
    const [r, g, b] = rgb;
    const maxC = Math.max(r, g, b);
    // Case 1: Dark empty-tube interior (like RGB (0, 15, 5))
    if (maxC <= 32) return true;
    // Case 2: Matches background color (transparent glass empty tube)
    if (rgbDist(rgb, localBg) <= 26) return true;
    return false;
  }

  // --- Perceptual CIELAB Clustering with Capacity-Aware Refinement ---

  function clusterSlotColors(samples, capacity) {
    // samples: array of { tubeIdx, slotIdx, rgb, lab }
    const n = samples.length;
    if (n === 0) return { assignments: [], palette: [], confidence: 1 };

    // Determine target cluster count K
    // If n is a multiple of capacity (standard case!), we know there are K = n / capacity distinct colors.
    const exactMultiple = (n % capacity === 0);
    const targetK = exactMultiple ? Math.round(n / capacity) : null;

    // Agglomerative Hierarchical Clustering (Average Linkage in CIELAB)
    let clusters = samples.map((s, idx) => ({
      members: [idx],
      labSum: [s.lab[0], s.lab[1], s.lab[2]],
      rgbSum: [s.rgb[0], s.rgb[1], s.rgb[2]]
    }));

    function centroidLab(cl) {
      const m = cl.members.length;
      return [cl.labSum[0] / m, cl.labSum[1] / m, cl.labSum[2] / m];
    }

    function avgLinkDist(c1, c2) {
      let total = 0;
      for (const i of c1.members) {
        for (const j of c2.members) {
          total += labDist(samples[i].lab, samples[j].lab);
        }
      }
      return total / (c1.members.length * c2.members.length);
    }

    const mergeThreshold = 19.0; // ΔE threshold when targetK is unknown

    while (clusters.length > 1) {
      if (targetK !== null && clusters.length <= targetK) break;
      let bestI = -1, bestJ = -1, bestD = Infinity;
      for (let i = 0; i < clusters.length; i++) {
        for (let j = i + 1; j < clusters.length; j++) {
          // When targetK is known, avoid merging two clusters whose combined size > capacity unless needed
          const combined = clusters[i].members.length + clusters[j].members.length;
          let d = avgLinkDist(clusters[i], clusters[j]);
          if (targetK !== null && combined > capacity) {
            d += 22; // gentle penalty to prefer balanced size-4 clusters
          }
          if (d < bestD) {
            bestD = d; bestI = i; bestJ = j;
          }
        }
      }
      if (targetK === null && bestD > mergeThreshold) break;
      // Merge bestJ into bestI
      const a = clusters[bestI], b = clusters[bestJ];
      a.members = a.members.concat(b.members);
      a.labSum[0] += b.labSum[0]; a.labSum[1] += b.labSum[1]; a.labSum[2] += b.labSum[2];
      a.rgbSum[0] += b.rgbSum[0]; a.rgbSum[1] += b.rgbSum[1]; a.rgbSum[2] += b.rgbSum[2];
      clusters.splice(bestJ, 1);
    }

    // Build initial assignments and check if balanced refinement helps
    const assignments = new Array(n);
    const centroids = clusters.map((c) => centroidLab(c));
    for (let cid = 0; cid < clusters.length; cid++) {
      for (const idx of clusters[cid].members) {
        assignments[idx] = cid;
      }
    }

    // If exactMultiple and any cluster size != capacity, try gentle nearest-centroid rebalance
    // ONLY if the moved sample is reasonably close (ΔE < 35) to its new cluster!
    if (exactMultiple && targetK === clusters.length) {
      for (let iter = 0; iter < 12; iter++) {
        const counts = new Array(clusters.length).fill(0);
        for (const c of assignments) counts[c]++;
        const over = counts.findIndex((cnt) => cnt > capacity);
        const under = counts.findIndex((cnt) => cnt < capacity);
        if (over === -1 || under === -1) break;

        let bestMove = null;
        for (let i = 0; i < n; i++) {
          if (assignments[i] !== over) continue;
          const dOld = labDist(samples[i].lab, centroids[over]);
          const dNew = labDist(samples[i].lab, centroids[under]);
          const cost = dNew - dOld;
          if (dNew < 35 && (!bestMove || cost < bestMove.cost)) {
            bestMove = { i, cost };
          }
        }
        if (!bestMove) break;
        assignments[bestMove.i] = under;
      }
    }

    // Recompute final palette colors & names
    const palette = [];
    for (let cid = 0; cid < clusters.length; cid++) {
      const idxs = [];
      for (let i = 0; i < n; i++) if (assignments[i] === cid) idxs.push(i);
      if (!idxs.length) continue;
      const rs = idxs.map((i) => samples[i].rgb[0]);
      const gs = idxs.map((i) => samples[i].rgb[1]);
      const bs = idxs.map((i) => samples[i].rgb[2]);
      const rgb = [median(rs), median(gs), median(bs)];
      palette.push({
        id: cid,
        rgb,
        hex: rgbToHex(rgb[0], rgb[1], rgb[2]),
        name: suggestColorName(rgb),
        count: idxs.length
      });
    }

    // Compact IDs sequentially 0..P-1 and sort consistently by first appearance
    const idMap = new Map();
    const compactPalette = [];
    for (let i = 0; i < n; i++) {
      const oldId = assignments[i];
      if (!idMap.has(oldId)) {
        const newId = compactPalette.length;
        idMap.set(oldId, newId);
        const p = palette.find((x) => x.id === oldId);
        compactPalette.push({ ...p, id: newId });
      }
      assignments[i] = idMap.get(oldId);
    }
    makeUniqueNames(compactPalette);

    // Measure minimum inter-cluster distance for diagnostics
    let minInterDist = Infinity;
    for (let i = 0; i < compactPalette.length; i++) {
      const li = rgbToLab(...compactPalette[i].rgb);
      for (let j = i + 1; j < compactPalette.length; j++) {
        const lj = rgbToLab(...compactPalette[j].rgb);
        const d = labDist(li, lj);
        if (d < minInterDist) minInterDist = d;
      }
    }

    return {
      assignments,
      palette: compactPalette,
      minInterDist: isFinite(minInterDist) ? minInterDist : 100
    };
  }

  // --- Main Entry Point ---

  function analyzeImage(imageData, options = {}) {
    const capacity = options.capacity || 4;
    const { boxes, globalBg } = detectTubeBoxes(imageData, options);

    if (!boxes.length) {
      return {
        ok: false,
        error: 'Không phát hiện được ống nghiệm nào trong ảnh. Hãy thử ảnh rõ nét hơn hoặc cắt gọn vùng ống nghiệm.',
        boxes: [],
        tubes: [],
        palette: []
      };
    }

    const { topFrac, botFrac } = detectLiquidVerticalBounds(
      imageData.data,
      imageData.width,
      imageData.height,
      boxes,
      globalBg
    );

    const rawSlots = []; // per tube: array of length capacity (bottom->top), null if empty
    const filledSamples = [];

    for (let tIdx = 0; tIdx < boxes.length; tIdx++) {
      const box = boxes[tIdx];
      // Estimate local background immediately next to this tube
      const sampleBgX = Math.max(0, box.x0 - 8);
      const sampleBgY = Math.round((box.y0 + box.y1) / 2);
      const nearBg = getPx(imageData.data, imageData.width, sampleBgX, sampleBgY);
      const localBg = rgbDist(nearBg, globalBg) < 55 ? nearBg : globalBg;

      const sampled = [];
      for (let s = 0; s < capacity; s++) {
        const patch = sampleSlotColor(imageData.data, imageData.width, imageData.height, box, topFrac, botFrac, s, capacity);
        sampled.push({
          ...patch,
          isEmpty: isEmptySlotColor(patch.rgb, localBg)
        });
      }

      // Enforce liquid gravity: empty slots can only exist contiguously from the top down!
      let topFilled = capacity - 1;
      while (topFilled >= 0 && sampled[topFilled].isEmpty) {
        topFilled--;
      }

      const tubeSlots = [];
      for (let s = 0; s <= topFilled; s++) {
        const rgb = sampled[s].rgb;
        const sampleIdx = filledSamples.length;
        filledSamples.push({
          tubeIdx: tIdx,
          slotIdx: s,
          rgb,
          lab: rgbToLab(rgb[0], rgb[1], rgb[2])
        });
        tubeSlots.push(sampleIdx);
      }
      rawSlots.push(tubeSlots);
    }

    const { assignments, palette, minInterDist } = clusterSlotColors(filledSamples, capacity);

    // Assemble tubes (bottom-to-top color IDs)
    const tubes = rawSlots.map((slotIndices) => slotIndices.map((si) => assignments[si]));

    // Validate color counts
    const warnings = [];
    for (const col of palette) {
      if (col.count !== capacity) {
        warnings.push(`Màu "${col.name}" đang có ${col.count}/${capacity} ô (cần chỉnh sửa thủ công trước khi giải).`);
      }
    }
    if (tubes.every((t) => t.length === capacity)) {
      warnings.push('Không thấy ống trống nào! Nếu game có ống trống chưa nhận diện được, hãy nhấn "+ Thêm ống trống".');
    }

    return {
      ok: true,
      boxes,
      liquidBounds: { topFrac, botFrac },
      tubes,
      palette,
      capacity,
      warnings,
      diagnostics: {
        tubeCount: boxes.length,
        colorCount: palette.length,
        filledSlots: filledSamples.length,
        minInterDist: Math.round(minInterDist * 10) / 10
      }
    };
  }

  return {
    analyzeImage,
    rgbToLab,
    rgbToHsl,
    rgbToHex,
    labDist,
    suggestColorName
  };
});
