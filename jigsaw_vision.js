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
    const { xLo, xHi, yLo, yHi } = detectTrayBounds(data, w, h, bg);

    const fgThresh = 22;
    const isFg = (x, y) => {
      if (x < 0 || x >= w || y < 0 || y >= h) return false;
      const p = (y * w + x) * 4;
      return Math.abs(data[p] - bg[0]) + Math.abs(data[p + 1] - bg[1]) + Math.abs(data[p + 2] - bg[2]) > fgThresh;
    };

    // Project foreground onto X and Y
    const xProj = new Int32Array(w);
    const yProj = new Int32Array(h);
    for (let y = yLo; y < yHi; y++) {
      for (let x = xLo; x < xHi; x++) {
        if (isFg(x, y)) {
          xProj[x]++;
          yProj[y]++;
        }
      }
    }

    const smoothX = Math.max(6, Math.round((xHi - xLo) * 0.013));
    const smoothY = Math.max(6, Math.round((yHi - yLo) * 0.022));
    const xs = findPeriodicPeaks(xProj, xLo, xHi, 0.18, smoothX);
    const ys = findPeriodicPeaks(yProj, yLo, yHi, 0.20, smoothY);

    if (xs.length < 2 || ys.length < 2) {
      return {
        ok: false,
        error: 'Không phát hiện được lưới mảnh ghép trong ảnh. Hãy đảm bảo ảnh chụp rõ khung chứa các mảnh ghép.'
      };
    }

    const pitchX = (xs[xs.length - 1] - xs[0]) / (xs.length - 1);
    const pitchY = (ys[ys.length - 1] - ys[0]) / (ys.length - 1);
    const pitch = Math.min(pitchX, pitchY);

    // Find occupied tray cells
    const probeR = Math.max(5, Math.round(pitch * 0.14));
    const probeStep = Math.max(1, Math.round(probeR / 6));
    const rawCenters = [];
    for (let r = 0; r < ys.length; r++) {
      for (let c = 0; c < xs.length; c++) {
        const cx = xs[c], cy = ys[r];
        let fgCnt = 0, tot = 0;
        for (let oy = -probeR; oy <= probeR; oy += probeStep) {
          for (let ox = -probeR; ox <= probeR; ox += probeStep) {
            tot++;
            if (isFg(Math.round(cx + ox), Math.round(cy + oy))) fgCnt++;
          }
        }
        if (fgCnt / tot >= 0.35) {
          rawCenters.push({ trayR: r, trayC: c, cx, cy });
        }
      }
    }

    if (rawCenters.length < 4) {
      return {
        ok: false,
        error: `Chỉ phát hiện được ${rawCenters.length} mảnh ghép. Hãy thử ảnh rõ hơn hoặc cắt gọn vùng mảnh ghép.`
      };
    }

    // Auto-detect exact core square bevel boundaries (offL, offR, offT, offB) relative to tray cell centers!
    // Scans shoulder tangent offsets (~0.19..0.24 * pitch) to skip center tab/blank.
    const sh1 = Math.round(pitch * 0.19);
    const sh2 = Math.round(pitch * 0.23);
    const dMin = Math.max(6, Math.round(pitch * 0.21));
    const dMax = Math.round(pitch * 0.42);

    function findBevelOffset(axis, sign) {
      // Measure both brightness (detects white/silver 3D bevel line) and fg fraction (fallback for bevel-less pieces)
      const lumas = [];
      const fgFracs = [];
      for (let d = dMin; d <= dMax; d++) {
        let lSum = 0, lCnt = 0, fgCnt = 0;
        for (const rc of rawCenters) {
          for (const s of [-sh2, -sh1, sh1, sh2]) {
            const x = Math.round(rc.cx + (axis === 'x' ? sign * d : s));
            const y = Math.round(rc.cy + (axis === 'y' ? sign * d : s));
            if (x >= 0 && x < w && y >= 0 && y < h) {
              const p = (y * w + x) * 4;
              lSum += (data[p] + data[p + 1] + data[p + 2]) / 3;
              lCnt++;
              if (isFg(x, y)) fgCnt++;
            }
          }
        }
        lumas.push({ d, v: lCnt ? lSum / lCnt : 0 });
        fgFracs.push({ d, f: lCnt ? fgCnt / lCnt : 0 });
      }

      // Check if there is a prominent bright bevel peak (significantly brighter than interior at dMin)
      const interiorLuma = lumas[0].v;
      let peak = lumas[0];
      for (const item of lumas) {
        if (item.v > peak.v) peak = item;
      }
      if (peak.v > interiorLuma + 18) {
        return { d: peak.d, hasBevel: true };
      }

      // Fallback (no bright bevel): last offset where fg fraction >= 0.55
      let lastFg = dMin;
      for (const item of fgFracs) {
        if (item.f >= 0.55) lastFg = item.d;
      }
      return { d: lastFg, hasBevel: false };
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

    // Classify all 4 edges (T, R, B, L) into +1 (TAB), -1 (BLANK), 0 (FLAT)
    const outStart = Math.max(3, Math.round(coreW * 0.10));
    const outEnd = Math.max(outStart + 3, Math.round(coreW * 0.23));
    const outSpan = Math.max(2, Math.round(coreW * 0.08));
    const inStart = 0;
    const inEnd = Math.max(4, Math.round(coreW * 0.11));
    const inSpan = Math.max(2, Math.round(coreW * 0.06));

    for (const p of pieces) {
      for (const side of ['T', 'R', 'B', 'L']) {
        const bd = (side === 'T' || side === 'B') ? hh : hw;
        let outFg = 0, outTot = 0;
        for (let d = Math.round(bd + outStart); d <= Math.round(bd + outEnd); d++) {
          for (let s = -outSpan; s <= outSpan; s++) {
            const x = Math.round(p.cx + (side === 'L' ? -d : side === 'R' ? d : s));
            const y = Math.round(p.cy + (side === 'T' ? -d : side === 'B' ? d : s));
            outTot++;
            if (isFg(x, y)) outFg++;
          }
        }
        let inFg = 0, inTot = 0;
        for (let d = Math.round(bd - inEnd); d <= Math.round(bd - inStart); d++) {
          for (let s = -inSpan; s <= inSpan; s++) {
            const x = Math.round(p.cx + (side === 'L' ? -d : side === 'R' ? d : s));
            const y = Math.round(p.cy + (side === 'T' ? -d : side === 'B' ? d : s));
            inTot++;
            if (isFg(x, y)) inFg++;
          }
        }
        const outRatio = outTot ? outFg / outTot : 0;
        const inRatio = inTot ? inFg / inTot : 1;
        p.e[side] = outRatio > 0.45 ? 1 : (inRatio < 0.65 ? -1 : 0);
      }
    }

    // Infer assembled puzzle grid size R_grid x C_grid from flat borders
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

    // Auto-detect tab tip bevel depth & blank wall bevel depth (relative to core bevel)
    let uTab = Math.round(coreW * 0.255);
    let uBlank = Math.round(coreW * 0.255);
    if (hasBevel) {
      const uMin = Math.max(4, Math.round(coreW * 0.14));
      const uMax = Math.round(coreW * 0.36);
      let bestTabL = -1, bestBlankL = -1;
      for (let u = uMin; u <= uMax; u++) {
        let ts = 0, tc = 0, bs = 0, bc = 0;
        for (const p of pieces) {
          if (p.e.R === 1) {
            const x = Math.min(w - 1, Math.round(p.xR + u));
            const y = Math.round(p.cy);
            const idx = (y * w + x) * 4;
            ts += (data[idx] + data[idx + 1] + data[idx + 2]) / 3;
            tc++;
          } else if (p.e.R === -1) {
            const x = Math.max(0, Math.round(p.xR - u));
            const y = Math.round(p.cy);
            const idx = (y * w + x) * 4;
            bs += (data[idx] + data[idx + 1] + data[idx + 2]) / 3;
            bc++;
          }
        }
        if (tc && ts / tc > bestTabL) { bestTabL = ts / tc; uTab = u; }
        if (bc && bs / bc > bestBlankL) { bestBlankL = bs / bc; uBlank = u; }
      }
    }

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
    const isInPlaceGrid = (ys.length === R && xs.length === C && pieces.length === R * C);

    return {
      ok: true,
      bg,
      fgThresh,
      trayRows: ys.length,
      trayCols: xs.length,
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
