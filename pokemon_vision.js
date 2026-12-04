/**
 * pokemon_vision.js - Automatic Pokemon / Pikachu / Onet Connect Board, Grid (R x C),
 * Empty Cell, and Robust Icon Cluster Detector.
 *
 * Designed for both tightly-cropped screenshots and full-window Live Capture:
 * - Detects persistent outer rounded board frame (survives mid-game & end-game when most tiles are cleared)
 * - Auto-infers exact grid dimensions (R x C) from tile seams & bright tile borders
 * - Supports Live Capture board-box calibration lock & stable prototype IDs across frames
 * - Uses foreground-union 85%-trimmed RGB delta distance with +/-1 shift tolerance
 *   (robust to hover highlights, selection glows, and mouse cursors covering part of an icon)
 * - Parity-aware hierarchical clustering repairs occluded/hovered singleton tiles
 *
 * Works in Browser (Canvas ImageData) and Node.js. Zero external dependencies.
 */

(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.PokemonVision = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const PATCH_S = 16;

  // High-contrast palette for labeling icon classes on overlays
  const CLASS_COLORS = [
    '#38bdf8', '#f472b6', '#facc15', '#4ade80', '#fb923c',
    '#a78bfa', '#2dd4bf', '#f87171', '#a3e635', '#60a5fa',
    '#fb7185', '#fbbf24', '#34d399', '#c084fc', '#22d3ee',
    '#f97316', '#818cf8', '#e879f9', '#84cc16', '#f59e0b',
    '#06b6d4', '#ec4899', '#10b981', '#6366f1', '#ef4444',
    '#14b8a6', '#eab308', '#8b5cf6', '#d946ef', '#0ea5e9',
    '#22c55e', '#f43f5e'
  ];

  function median(arr) {
    if (!arr.length) return 0;
    const s = arr.slice().sort((a, b) => a - b);
    return s[s.length >> 1];
  }

  function rgbDist(a, b) {
    const dr = a[0] - b[0];
    const dg = a[1] - b[1];
    const db = a[2] - b[2];
    return Math.sqrt(dr * dr + dg * dg + db * db);
  }

  function lumaOf(r, g, b) {
    return (r * 77 + g * 150 + b * 29) >> 8;
  }

  function rgbToHex(rgb) {
    const c = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
    return '#' + c(rgb[0]) + c(rgb[1]) + c(rgb[2]);
  }

  function makeGetPx(data, w, h) {
    return function getPx(x, y) {
      const cx = Math.max(0, Math.min(w - 1, Math.round(x)));
      const cy = Math.max(0, Math.min(h - 1, Math.round(y)));
      const p = (cy * w + cx) * 4;
      return [data[p], data[p + 1], data[p + 2]];
    };
  }

  // --- Stage 1: Outer Frame & Tile Grid Bounding Box Detection ---

  function estimateBackground(data, w, h) {
    const rs = [], gs = [], bs = [];
    const pts = [];
    // Sample edges & corners
    for (let i = 0; i < 12; i++) {
      const fy = 0.08 + (i / 11) * 0.84;
      pts.push([2, Math.round(fy * h)]);
      pts.push([w - 3, Math.round(fy * h)]);
    }
    for (let i = 0; i < 12; i++) {
      const fx = 0.08 + (i / 11) * 0.84;
      pts.push([Math.round(fx * w), 2]);
      pts.push([Math.round(fx * w), h - 3]);
    }
    for (const [x, y] of pts) {
      const p = (Math.max(0, Math.min(h - 1, y)) * w + Math.max(0, Math.min(w - 1, x))) * 4;
      rs.push(data[p]);
      gs.push(data[p + 1]);
      bs.push(data[p + 2]);
    }
    return [median(rs), median(gs), median(bs)];
  }

  function extractLineCandidates(counts, minVal, mergeGap) {
    const runs = [];
    for (let i = 0; i < counts.length; i++) {
      if (counts[i] < minVal) continue;
      if (runs.length && i <= runs[runs.length - 1].end + mergeGap) {
        const cur = runs[runs.length - 1];
        cur.end = i;
        if (counts[i] > cur.peakVal) {
          cur.peakVal = counts[i];
          cur.peakIdx = i;
        }
      } else {
        runs.push({ start: i, end: i, peakIdx: i, peakVal: counts[i] });
      }
    }
    return runs;
  }

  function detectOuterFrame(data, w, h, bg) {
    const bgLuma = lumaOf(bg[0], bg[1], bg[2]);

    // Check for a top HUD divider bar (common on full-screen browser captures)
    let yScanStart = 0;
    const hudX0 = Math.round(w * 0.12);
    const hudX1 = Math.round(w * 0.88);
    for (let y = Math.round(h * 0.03); y < Math.round(h * 0.15); y++) {
      let lineHits = 0, gapHits = 0, tot = 0;
      for (let x = hudX0; x < hudX1; x += 6) {
        tot++;
        const p1 = (y * w + x) * 4;
        const p2 = (Math.min(h - 1, y + 6) * w + x) * 4;
        const d1 = Math.abs(data[p1] - bg[0]) + Math.abs(data[p1 + 1] - bg[1]) + Math.abs(data[p1 + 2] - bg[2]);
        const d2 = Math.abs(data[p2] - bg[0]) + Math.abs(data[p2 + 1] - bg[1]) + Math.abs(data[p2 + 2] - bg[2]);
        if (d1 > 28) lineHits++;
        if (d2 < 24) gapHits++;
      }
      if (tot > 0 && lineHits / tot > 0.78 && gapHits / tot > 0.78) {
        yScanStart = y + 6;
      }
    }

    // Look for outer frame border lines: pixels visibly brighter/different than bg
    // with bg-like pixels just outside (left of left border, right of right border, etc.)
    const leftVotes = new Int32Array(w);
    const rightVotes = new Int32Array(w);
    const topVotes = new Int32Array(h);
    const botVotes = new Int32Array(h);

    const isBorderPx = (x, y) => {
      const p = (y * w + x) * 4;
      const dr = data[p] - bg[0];
      const dg = data[p + 1] - bg[1];
      const db = data[p + 2] - bg[2];
      return (dr * dr + dg * dg + db * db) > 480; // dist > ~22
    };
    const isBgPx = (x, y) => {
      const p = (y * w + x) * 4;
      const dr = data[p] - bg[0];
      const dg = data[p + 1] - bg[1];
      const db = data[p + 2] - bg[2];
      return (dr * dr + dg * dg + db * db) < 360; // dist < ~19
    };

    const yStep = Math.max(2, Math.round(h / 240));
    const xStep = Math.max(2, Math.round(w / 320));
    const padOut = Math.max(3, Math.round(Math.min(w, h) * 0.005));

    for (let y = Math.max(2, yScanStart); y < h - 2; y += yStep) {
      for (let x = padOut; x < Math.round(w * 0.42); x++) {
        if (isBorderPx(x, y) && isBgPx(x - padOut, y)) {
          leftVotes[x] += yStep;
        }
      }
      for (let x = w - 1 - padOut; x > Math.round(w * 0.58); x--) {
        if (isBorderPx(x, y) && isBgPx(x + padOut, y)) {
          rightVotes[x] += yStep;
        }
      }
    }

    for (let x = 2; x < w - 2; x += xStep) {
      for (let y = Math.max(padOut, yScanStart); y < Math.round(h * 0.45); y++) {
        if (isBorderPx(x, y) && isBgPx(x, y - padOut)) {
          topVotes[y] += xStep;
        }
      }
      for (let y = h - 1 - padOut; y > Math.round(h * 0.55); y--) {
        if (isBorderPx(x, y) && isBgPx(x, y + padOut)) {
          botVotes[y] += xStep;
        }
      }
    }

    const leftRuns = extractLineCandidates(leftVotes, h * 0.25, 3);
    const rightRuns = extractLineCandidates(rightVotes, h * 0.25, 3);
    const topRuns = extractLineCandidates(topVotes, w * 0.25, 3);
    const botRuns = extractLineCandidates(botVotes, w * 0.25, 3);

    // Evaluate candidate frame rectangles by verifying border continuity along all 4 sides
    let bestFrame = null;
    let bestScore = -1e9;

    const maxCand = 6;
    const L = leftRuns.slice(0, maxCand);
    const Rr = rightRuns.slice(-maxCand);
    const T = topRuns.slice(0, maxCand);
    const B = botRuns.slice(-maxCand);

    for (const lr of L) {
      for (const rr of Rr) {
        const fw = rr.peakIdx - lr.peakIdx;
        if (fw < w * 0.28) continue;
        for (const tr of T) {
          for (const br of B) {
            const fh = br.peakIdx - tr.peakIdx;
            if (fh < h * 0.28) continue;
            const ar = fw / fh;
            if (ar < 0.55 || ar > 2.6) continue;

            // Measure border coverage on the 4 segments (skipping rounded corners by 8%)
            const xA = Math.round(lr.peakIdx + fw * 0.08);
            const xB = Math.round(rr.peakIdx - fw * 0.08);
            const yA = Math.round(tr.peakIdx + fh * 0.08);
            const yB = Math.round(br.peakIdx - fh * 0.08);

            let topHit = 0, botHit = 0, hTot = 0;
            for (let x = xA; x <= xB; x += 6) {
              hTot++;
              if (isBorderPx(x, tr.peakIdx) || isBorderPx(x, tr.peakIdx + 1) || isBorderPx(x, Math.max(0, tr.peakIdx - 1))) topHit++;
              if (isBorderPx(x, br.peakIdx) || isBorderPx(x, br.peakIdx - 1) || isBorderPx(x, Math.min(h - 1, br.peakIdx + 1))) botHit++;
            }
            let leftHit = 0, rightHit = 0, vTot = 0;
            for (let y = yA; y <= yB; y += 6) {
              vTot++;
              if (isBorderPx(lr.peakIdx, y) || isBorderPx(lr.peakIdx + 1, y) || isBorderPx(Math.max(0, lr.peakIdx - 1), y)) leftHit++;
              if (isBorderPx(rr.peakIdx, y) || isBorderPx(rr.peakIdx - 1, y) || isBorderPx(Math.min(w - 1, rr.peakIdx + 1), y)) rightHit++;
            }

            const covT = hTot ? topHit / hTot : 0;
            const covB = hTot ? botHit / hTot : 0;
            const covL = vTot ? leftHit / vTot : 0;
            const covR = vTot ? rightHit / vTot : 0;
            const minCov = Math.min(covT, covB, covL, covR);
            const avgCov = 0.25 * (covT + covB + covL + covR);
            if (minCov < 0.72) continue;

            // Check that inside the frame there is actual tile energy (higher than flat empty panel)
            const areaRatio = (fw * fh) / (w * h);
            const sc = avgCov * 100 + minCov * 50 + areaRatio * 35;
            if (sc > bestScore) {
              bestScore = sc;
              bestFrame = {
                fx0: lr.peakIdx,
                fy0: tr.peakIdx,
                fx1: rr.peakIdx,
                fy1: br.peakIdx,
                fw,
                fh,
                coverage: avgCov,
                bgLuma
              };
            }
          }
        }
      }
    }

    return bestFrame;
  }

  function findTileBoundsFromFrame(data, w, h, frame, bg) {
    const { fx0, fy0, fx1, fy1, fw, fh } = frame;
    const maxInsetX = Math.max(8, Math.round(fw * 0.032));
    const maxInsetY = Math.max(8, Math.round(fh * 0.032));
    const minInset = 2;

    const isTileBright = (x, y) => {
      const p = (y * w + x) * 4;
      const dr = data[p] - bg[0];
      const dg = data[p + 1] - bg[1];
      const db = data[p + 2] - bg[2];
      return (dr * dr + dg * dg + db * db) > 1200; // dist > ~35 (bright tile border/interior)
    };

    // Scan inward from each frame edge after passing the outer frame stroke & dark padding
    function scanLeft() {
      let sawDark = false;
      for (let dx = minInset; dx <= maxInsetX; dx++) {
        const x = fx0 + dx;
        let hits = 0, tot = 0;
        for (let y = Math.round(fy0 + fh * 0.06); y <= Math.round(fy1 - fh * 0.06); y += 4) {
          tot++;
          if (isTileBright(x, y)) hits++;
        }
        const ratio = tot ? hits / tot : 0;
        if (!sawDark && ratio < 0.05) sawDark = true;
        else if (sawDark && ratio > 0.08) return Math.max(minInset, dx - 1.5);
      }
      return null;
    }
    function scanRight() {
      let sawDark = false;
      for (let dx = minInset; dx <= maxInsetX; dx++) {
        const x = fx1 - dx;
        let hits = 0, tot = 0;
        for (let y = Math.round(fy0 + fh * 0.06); y <= Math.round(fy1 - fh * 0.06); y += 4) {
          tot++;
          if (isTileBright(x, y)) hits++;
        }
        const ratio = tot ? hits / tot : 0;
        if (!sawDark && ratio < 0.05) sawDark = true;
        else if (sawDark && ratio > 0.08) return Math.max(minInset, dx - 1.5);
      }
      return null;
    }
    function scanTop() {
      let sawDark = false;
      for (let dy = minInset; dy <= maxInsetY; dy++) {
        const y = fy0 + dy;
        let hits = 0, tot = 0;
        for (let x = Math.round(fx0 + fw * 0.06); x <= Math.round(fx1 - fw * 0.06); x += 4) {
          tot++;
          if (isTileBright(x, y)) hits++;
        }
        const ratio = tot ? hits / tot : 0;
        if (!sawDark && ratio < 0.05) sawDark = true;
        else if (sawDark && ratio > 0.08) return Math.max(minInset, dy - 1.5);
      }
      return null;
    }
    function scanBot() {
      let sawDark = false;
      for (let dy = minInset; dy <= maxInsetY; dy++) {
        const y = fy1 - dy;
        let hits = 0, tot = 0;
        for (let x = Math.round(fx0 + fw * 0.06); x <= Math.round(fx1 - fw * 0.06); x += 4) {
          tot++;
          if (isTileBright(x, y)) hits++;
        }
        const ratio = tot ? hits / tot : 0;
        if (!sawDark && ratio < 0.05) sawDark = true;
        else if (sawDark && ratio > 0.08) return Math.max(minInset, dy - 1.5);
      }
      return null;
    }

    const iL = scanLeft();
    const iR = scanRight();
    const iT = scanTop();
    const iB = scanBot();
    const valid = [iL, iR, iT, iB].filter((v) => v !== null);
    const fallback = valid.length ? median(valid) : Math.max(4, fw * 0.006);

    const bx0 = fx0 + (iL !== null ? iL : fallback);
    const bx1 = fx1 - (iR !== null ? iR : fallback);
    const by0 = fy0 + (iT !== null ? iT : fallback);
    const by1 = fy1 - (iB !== null ? iB : fallback);

    return {
      bx0, by0, bx1, by1,
      bw: bx1 - bx0,
      bh: by1 - by0,
      frame
    };
  }

  function findFallbackBoardBox(data, w, h, bg) {
    // Projection fallback when there is no outer container stroke (e.g. tight crop directly on tiles)
    const xProj = new Int32Array(w);
    const yProj = new Int32Array(h);
    const xLo = Math.round(w * 0.005);
    const xHi = Math.round(w * 0.995);
    const yLo = Math.round(h * 0.005);
    const yHi = Math.round(h * 0.995);

    for (let y = yLo; y < yHi; y += 2) {
      const ro = y * w * 4;
      for (let x = xLo; x < xHi; x += 2) {
        const p = ro + x * 4;
        const dr = data[p] - bg[0];
        const dg = data[p + 1] - bg[1];
        const db = data[p + 2] - bg[2];
        if (dr * dr + dg * dg + db * db > 1200) {
          xProj[x] += 2;
          yProj[y] += 2;
        }
      }
    }

    let bx0 = -1, bx1 = -1, by0 = -1, by1 = -1;
    for (let x = xLo; x < xHi; x++) if (xProj[x] > h * 0.10) { bx0 = x; break; }
    for (let x = xHi - 1; x >= xLo; x--) if (xProj[x] > h * 0.10) { bx1 = x + 1; break; }
    for (let y = yLo; y < yHi; y++) if (yProj[y] > w * 0.10) { by0 = y; break; }
    for (let y = yHi - 1; y >= yLo; y--) if (yProj[y] > w * 0.10) { by1 = y + 1; break; }

    if (bx0 < 0 || by0 < 0 || bx1 - bx0 < w * 0.25 || by1 - by0 < h * 0.25) {
      return null;
    }

    // Skip thin outer container border + dark padding gap if present
    const skipBorder = (proj, start, step, limit, thr) => {
      let sawDark = false;
      for (let i = 0; i < limit; i++) {
        const pos = start + i * step;
        if (pos < 0 || pos >= proj.length) break;
        if (!sawDark && proj[pos] < thr * 0.35) sawDark = true;
        else if (sawDark && proj[pos] >= thr) return pos;
      }
      return start;
    };
    const limX = Math.max(12, Math.round((bx1 - bx0) * 0.03));
    const limY = Math.max(12, Math.round((by1 - by0) * 0.03));
    bx0 = skipBorder(xProj, bx0, 1, limX, h * 0.10);
    bx1 = skipBorder(xProj, bx1 - 1, -1, limX, h * 0.10) + 1;
    by0 = skipBorder(yProj, by0, 1, limY, w * 0.10);
    by1 = skipBorder(yProj, by1 - 1, -1, limY, w * 0.10) + 1;

    const rx0 = Math.max(0, bx0 - 1.5);
    const ry0 = Math.max(0, by0 - 1.5);
    const rx1 = Math.min(w, bx1 + 1.5);
    const ry1 = Math.min(h, by1 + 1.5);
    return {
      bx0: rx0,
      by0: ry0,
      bx1: rx1,
      by1: ry1,
      bw: rx1 - rx0,
      bh: ry1 - ry0,
      frame: null
    };
  }

  // --- Stage 2: Auto-Detect Grid Size (R x C) ---

  function detectGridDimensions(data, w, h, box, bg) {
    const getPx = makeGetPx(data, w, h);
    const { bx0, by0, bw, bh } = box;

    // Precompute vertical & horizontal seam dark-trough / border-crest profiles inside the board
    const bgLuma = lumaOf(bg[0], bg[1], bg[2]);

    function pxLuma(x, y) {
      const rgb = getPx(x, y);
      return lumaOf(rgb[0], rgb[1], rgb[2]);
    }

    // Score a vertical seam at x: dark trough at x flanked by brighter tile borders at x +/- [2..5]
    function vSeamScore(sx, rows, ch) {
      let scoreSum = 0;
      let active = 0;
      const probes = Math.min(rows, 10);
      for (let r = 0; r < probes; r++) {
        const rr = Math.floor((r + 0.5) * rows / probes);
        const y = by0 + (rr + 0.5) * ch;
        let sMin = 255;
        for (let dx = -2; dx <= 2; dx++) {
          const l = pxLuma(sx + dx, y);
          if (l < sMin) sMin = l;
        }
        let lMax = 0, rMax = 0;
        for (let dx = 2; dx <= 6; dx++) {
          const ll = pxLuma(sx - dx, y);
          const rl = pxLuma(sx + dx, y);
          if (ll > lMax) lMax = ll;
          if (rl > rMax) rMax = rl;
        }
        if (Math.max(lMax, rMax) > bgLuma + 16) {
          active++;
          scoreSum += (0.5 * (lMax + rMax) - sMin);
        }
      }
      return active > 0 ? scoreSum / probes : 0;
    }

    function hSeamScore(sy, cols, cw) {
      let scoreSum = 0;
      let active = 0;
      const probes = Math.min(cols, 12);
      for (let c = 0; c < probes; c++) {
        const cc = Math.floor((c + 0.5) * cols / probes);
        const x = bx0 + (cc + 0.5) * cw;
        let sMin = 255;
        for (let dy = -2; dy <= 2; dy++) {
          const l = pxLuma(x, sy + dy);
          if (l < sMin) sMin = l;
        }
        let tMax = 0, bMax = 0;
        for (let dy = 2; dy <= 6; dy++) {
          const tl = pxLuma(x, sy - dy);
          const bl = pxLuma(x, sy + dy);
          if (tl > tMax) tMax = tl;
          if (bl > bMax) bMax = bl;
        }
        if (Math.max(tMax, bMax) > bgLuma + 16) {
          active++;
          scoreSum += (0.5 * (tMax + bMax) - sMin);
        }
      }
      return active > 0 ? scoreSum / probes : 0;
    }

    let bestRC = null;
    let bestSc = -1e9;

    for (let candC = 4; candC <= 20; candC++) {
      const cw = bw / candC;
      if (cw < 24) continue;
      for (let candR = 4; candR <= 16; candR++) {
        if ((candR * candC) % 2 !== 0) continue; // Onet/Pokemon always has even tile count
        const ch = bh / candR;
        if (ch < 24) continue;
        const sqErr = Math.abs(cw - ch) / Math.max(cw, ch);
        if (sqErr > 0.16) continue;

        let vSum = 0;
        for (let k = 1; k < candC; k++) vSum += vSeamScore(bx0 + k * cw, candR, ch);
        const vMean = candC > 1 ? vSum / (candC - 1) : 0;

        let hSum = 0;
        for (let k = 1; k < candR; k++) hSum += hSeamScore(by0 + k * ch, candC, cw);
        const hMean = candR > 1 ? hSum / (candR - 1) : 0;

        // Penalize half-resolution harmonics (e.g. 4x6 when true grid is 8x12):
        // at 4x6, cell midpoints land right on real seams!
        let vMidSum = 0;
        for (let c = 0; c < candC; c++) vMidSum += vSeamScore(bx0 + (c + 0.5) * cw, candR, ch);
        const vMid = vMidSum / candC;

        let hMidSum = 0;
        for (let r = 0; r < candR; r++) hMidSum += hSeamScore(by0 + (r + 0.5) * ch, candC, cw);
        const hMid = hMidSum / candR;

        const seamScore = 0.5 * (vMean + hMean);
        const midPenalty = 0.55 * (vMid + hMid);
        const sc = seamScore - midPenalty - sqErr * 220;

        if (sc > bestSc) {
          bestSc = sc;
          bestRC = [candR, candC];
        }
      }
    }

    if (!bestRC) {
      // Fallback: pick nearest square-tile (R, C) with even R*C
      const estC = Math.max(4, Math.min(16, Math.round(bw / Math.max(32, bh / 8))));
      const estR = Math.max(4, Math.min(14, Math.round(bh / (bw / estC))));
      bestRC = [(estR * estC) % 2 === 0 ? estR : estR + 1, estC];
    }

    return { rows: bestRC[0], cols: bestRC[1], seamScore: bestSc };
  }

  // --- Stage 3: Tile Feature Extraction & Empty Detection ---

  function extractCellFeature(data, w, h, box, r, c) {
    const { bx0, by0, cw, ch } = box;
    const tx = bx0 + c * cw;
    const ty = by0 + r * ch;

    const getPx = (px, py) => {
      const cx = Math.max(0, Math.min(w - 1, Math.round(px)));
      const cy = Math.max(0, Math.min(h - 1, Math.round(py)));
      const p = (cy * w + cx) * 4;
      return [data[p], data[p + 1], data[p + 2]];
    };

    // Estimate tile's own interior background from 8 perimeter points inside the tile border
    const bgRs = [], bgGs = [], bgBs = [];
    const bgProbes = [
      [0.14, 0.14], [0.86, 0.14], [0.14, 0.86], [0.86, 0.86],
      [0.50, 0.13], [0.50, 0.87], [0.13, 0.50], [0.87, 0.50]
    ];
    for (const [fx, fy] of bgProbes) {
      const rgb = getPx(tx + fx * cw, ty + fy * ch);
      bgRs.push(rgb[0]); bgGs.push(rgb[1]); bgBs.push(rgb[2]);
    }
    const tileBg = [median(bgRs), median(bgGs), median(bgBs)];

    // Box-averaged PATCH_S x PATCH_S descriptor over central [0.16..0.84] icon region
    const S = PATCH_S;
    const delta = new Float32Array(S * S * 3);
    const mag = new Float32Array(S * S);
    const pad = 0.16;
    const span = 0.68;

    let fgCount = 0;
    let maxDelta = 0;
    let sumR = 0, sumG = 0, sumB = 0;
    let fgSumR = 0, fgSumG = 0, fgSumB = 0;
    const rawR = new Float32Array(S * S);
    const rawG = new Float32Array(S * S);
    const rawB = new Float32Array(S * S);

    for (let gy = 0; gy < S; gy++) {
      const yA = Math.max(0, Math.min(h - 1, Math.floor(ty + (pad + (gy / S) * span) * ch)));
      const yB = Math.max(yA + 1, Math.min(h, Math.floor(ty + (pad + ((gy + 1) / S) * span) * ch)));
      for (let gx = 0; gx < S; gx++) {
        const xA = Math.max(0, Math.min(w - 1, Math.floor(tx + (pad + (gx / S) * span) * cw)));
        const xB = Math.max(xA + 1, Math.min(w, Math.floor(tx + (pad + ((gx + 1) / S) * span) * cw)));
        let sr = 0, sg = 0, sb = 0, cnt = 0;
        for (let py = yA; py < yB; py++) {
          const ro = py * w * 4;
          for (let px = xA; px < xB; px++) {
            const idx = ro + px * 4;
            sr += data[idx];
            sg += data[idx + 1];
            sb += data[idx + 2];
            cnt++;
          }
        }
        const rM = sr / cnt;
        const gM = sg / cnt;
        const bM = sb / cnt;
        const idx2 = gy * S + gx;
        rawR[idx2] = rM;
        rawG[idx2] = gM;
        rawB[idx2] = bM;
        sumR += rM; sumG += gM; sumB += bM;

        const dr = rM - tileBg[0];
        const dg = gM - tileBg[1];
        const db = bM - tileBg[2];
        const o = idx2 * 3;
        delta[o] = dr;
        delta[o + 1] = dg;
        delta[o + 2] = db;

        const m = Math.sqrt(dr * dr + dg * dg + db * db);
        mag[idx2] = m;
        if (m > maxDelta) maxDelta = m;
        if (m > 26) {
          fgCount++;
          fgSumR += rM; fgSumG += gM; fgSumB += bM;
        }
      }
    }

    const n = S * S;
    const mR = sumR / n, mG = sumG / n, mB = sumB / n;
    let varSum = 0;
    for (let i = 0; i < n; i++) {
      const dr = rawR[i] - mR;
      const dg = rawG[i] - mG;
      const db = rawB[i] - mB;
      varSum += dr * dr + dg * dg + db * db;
    }
    const innerStd = Math.sqrt(varSum / n);

    const occupied = fgCount >= 10 && innerStd >= 20 && maxDelta >= 58;
    const fgRgb = fgCount > 0
      ? [Math.round(fgSumR / fgCount), Math.round(fgSumG / fgCount), Math.round(fgSumB / fgCount)]
      : [Math.round(mR), Math.round(mG), Math.round(mB)];

    return {
      r,
      c,
      occupied,
      delta,
      mag,
      tileBg,
      fgRgb,
      fgCount,
      innerStd,
      maxDelta,
      rect: { x: tx, y: ty, w: cw, h: ch }
    };
  }

  // --- Stage 4: Robust Foreground-Union Trimmed Distance & Parity-Aware Clustering ---

  const SHIFT_OFFSETS = [[0, 0], [-1, 0], [1, 0], [0, -1], [0, 1]];
  // Reusable 256-bin histogram for O(N) zero-allocation 85%-trimmed mean
  const HIST = new Uint16Array(256);

  function tileDistanceShift(a, b, dx, dy) {
    const S = PATCH_S;
    const da = a.delta, db = b.delta;
    const ma = a.mag, mb = b.mag;
    HIST.fill(0);
    let count = 0;
    let maxBin = 0;
    for (let y = 1; y < S - 1; y++) {
      const y2 = y + dy;
      const rowA = y * S;
      const rowB = y2 * S;
      for (let x = 1; x < S - 1; x++) {
        const ia = rowA + x;
        const ib = rowB + (x + dx);
        if (ma[ia] < 24 && mb[ib] < 24) continue; // Ignore shared background
        const oa = ia * 3;
        const ob = ib * 3;
        const dr = da[oa] - db[ob];
        const dg = da[oa + 1] - db[ob + 1];
        const dbb = da[oa + 2] - db[ob + 2];
        // Quantize Euclidean RGB error [0..510] into 2-unit bins [0..255]
        let bin = (Math.sqrt(dr * dr + dg * dg + dbb * dbb) * 0.5) | 0;
        if (bin > 255) bin = 255;
        HIST[bin]++;
        if (bin > maxBin) maxBin = bin;
        count++;
      }
    }
    if (count < 6) return 999;
    // Drop worst 15% of foreground pixels -> ignores mouse cursors & local hover speculars
    const keep = Math.max(1, (count * 0.85) | 0);
    let rem = keep;
    let sum = 0;
    for (let bin = 0; bin <= maxBin && rem > 0; bin++) {
      const c = HIST[bin];
      if (!c) continue;
      const take = c < rem ? c : rem;
      sum += take * (bin * 2 + 1);
      rem -= take;
    }
    return sum / keep;
  }

  function tileDistance(a, b) {
    let best = tileDistanceShift(a, b, 0, 0);
    // Only test +/-1 shifts for borderline pairs (saves ~85% of shift checks)
    if (best < 12 || best > 58) return best;
    for (let i = 1; i < SHIFT_OFFSETS.length; i++) {
      const d = tileDistanceShift(a, b, SHIFT_OFFSETS[i][0], SHIFT_OFFSETS[i][1]);
      if (d < best) best = d;
    }
    return best;
  }

  function buildClusterPrototype(members) {
    const S = PATCH_S;
    const len3 = S * S * 3;
    const len1 = S * S;
    const delta = new Float32Array(len3);
    const mag = new Float32Array(len1);
    const n = members.length;
    for (const m of members) {
      for (let i = 0; i < len3; i++) delta[i] += m.delta[i];
    }
    for (let i = 0; i < len3; i++) delta[i] /= n;
    for (let i = 0, j = 0; i < len1; i++, j += 3) {
      mag[i] = Math.sqrt(delta[j] * delta[j] + delta[j + 1] * delta[j + 1] + delta[j + 2] * delta[j + 2]);
    }
    // Pick the cleanest member (closest to mean prototype) as visual thumbnail exemplar
    let bestMember = members[0];
    let bestD = Infinity;
    const proto = { delta, mag };
    for (const m of members) {
      const d = tileDistanceShift(m, proto, 0, 0);
      if (d < bestD) {
        bestD = d;
        bestMember = m;
      }
    }
    return {
      delta,
      mag,
      exemplar: bestMember,
      fgRgb: bestMember.fgRgb
    };
  }

  function clusterTiles(tiles, prevPrototypes) {
    const n = tiles.length;
    if (n === 0) return { clusters: [], oddCount: 0 };

    // Fast Live-Capture path: when prevPrototypes exist, try matching directly against them first!
    if (prevPrototypes && prevPrototypes.length >= 2) {
      const buckets = new Map();
      let allMatched = true;
      for (let i = 0; i < n; i++) {
        let bestId = -1;
        let bestD = Infinity;
        for (let pi = 0; pi < prevPrototypes.length; pi++) {
          const d = tileDistance(tiles[i], prevPrototypes[pi]);
          if (d < bestD) {
            bestD = d;
            bestId = prevPrototypes[pi].id;
            if (bestD < 14) break;
          }
        }
        if (bestD <= 36.0 && bestId > 0) {
          if (!buckets.has(bestId)) buckets.set(bestId, []);
          buckets.get(bestId).push(tiles[i]);
        } else {
          allMatched = false;
          break;
        }
      }
      if (allMatched) {
        let oddCheck = 0;
        for (const list of buckets.values()) {
          if (list.length % 2 === 1) oddCheck++;
        }
        if (oddCheck === 0) {
          const result = [];
          for (const [id, memberTiles] of buckets.entries()) {
            const proto = buildClusterPrototype(memberTiles);
            result.push({
              id,
              count: memberTiles.length,
              members: memberTiles,
              proto,
              color: CLASS_COLORS[(id - 1) % CLASS_COLORS.length]
            });
          }
          result.sort((a, b) => a.id - b.id);
          return { clusters: result, oddCount: 0 };
        }
      }
    }

    // Pairwise distance matrix
    const distMat = new Float32Array(n * n);
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const d = tileDistance(tiles[i], tiles[j]);
        distMat[i * n + j] = d;
        distMat[j * n + i] = d;
      }
    }

    // Start with each occupied tile in its own cluster
    const clusters = tiles.map((t, idx) => ({ members: [idx] }));

    function clusterDist(cA, cB) {
      let sum = 0;
      const ma = cA.members, mb = cB.members;
      for (let i = 0; i < ma.length; i++) {
        const row = ma[i] * n;
        for (let j = 0; j < mb.length; j++) {
          sum += distMat[row + mb[j]];
        }
      }
      return sum / (ma.length * mb.length);
    }

    // Phase 1: Standard average-linkage merging below tight similarity threshold
    const BASE_THRESHOLD = 33.5;
    while (clusters.length > 1) {
      let bestI = -1, bestJ = -1, bestD = Infinity;
      for (let i = 0; i < clusters.length; i++) {
        for (let j = i + 1; j < clusters.length; j++) {
          const d = clusterDist(clusters[i], clusters[j]);
          if (d < bestD) {
            bestD = d;
            bestI = i;
            bestJ = j;
          }
        }
      }
      if (bestD > BASE_THRESHOLD) break;
      clusters[bestI].members.push(...clusters[bestJ].members);
      clusters.splice(bestJ, 1);
    }

    // Phase 2: Parity-aware odd-cluster repair (handles strongly hovered / cursor-covered tiles)
    const PARITY_THRESHOLD = 43.0;
    while (true) {
      const oddIdxs = [];
      for (let i = 0; i < clusters.length; i++) {
        if (clusters[i].members.length % 2 === 1) oddIdxs.push(i);
      }
      if (oddIdxs.length < 2) break;

      let bestA = -1, bestB = -1, bestD = Infinity;
      for (let ii = 0; ii < oddIdxs.length; ii++) {
        for (let jj = ii + 1; jj < oddIdxs.length; jj++) {
          const ci = oddIdxs[ii], cj = oddIdxs[jj];
          const d = clusterDist(clusters[ci], clusters[cj]);
          if (d < bestD) {
            bestD = d;
            bestA = ci;
            bestB = cj;
          }
        }
      }
      if (bestD > PARITY_THRESHOLD) break;
      clusters[bestA].members.push(...clusters[bestB].members);
      clusters.splice(bestB, 1);
    }

    // Sort deterministically by top-leftmost tile position
    for (const cl of clusters) {
      cl.members.sort((a, b) => a - b);
    }
    clusters.sort((a, b) => a.members[0] - b.members[0]);

    // Build prototypes & assign stable IDs across Live Capture frames if prevPrototypes given
    const usedIds = new Set();
    const result = clusters.map((cl) => {
      const memberTiles = cl.members.map((idx) => tiles[idx]);
      const proto = buildClusterPrototype(memberTiles);
      return {
        id: 0,
        count: memberTiles.length,
        members: memberTiles,
        proto,
        color: '#38bdf8'
      };
    });

    if (prevPrototypes && prevPrototypes.length) {
      // Greedily match closest cluster <-> previous prototype so IDs stay steady during Live Capture
      const pairs = [];
      for (let ci = 0; ci < result.length; ci++) {
        for (let pi = 0; pi < prevPrototypes.length; pi++) {
          const d = tileDistance(result[ci].proto, prevPrototypes[pi]);
          if (d < 34) pairs.push({ ci, pi, d });
        }
      }
      pairs.sort((a, b) => a.d - b.d);
      const matchedC = new Set();
      for (const p of pairs) {
        if (matchedC.has(p.ci)) continue;
        const prevId = prevPrototypes[p.pi].id;
        if (usedIds.has(prevId)) continue;
        result[p.ci].id = prevId;
        usedIds.add(prevId);
        matchedC.add(p.ci);
      }
    }

    let nextId = 1;
    for (const cl of result) {
      if (!cl.id) {
        while (usedIds.has(nextId)) nextId++;
        cl.id = nextId;
        usedIds.add(nextId);
      }
      cl.color = CLASS_COLORS[(cl.id - 1) % CLASS_COLORS.length];
    }

    const oddCount = result.filter((cl) => cl.count % 2 === 1).length;
    return { clusters: result, oddCount };
  }

  // --- Main Entry Point ---

  function analyzePokemonImage(imageData, options = {}) {
    const w = imageData.width;
    const h = imageData.height;
    const data = imageData.data;

    const bg = estimateBackground(data, w, h);

    // Try reusing locked live board geometry if valid for current frame dimensions
    let box = null;
    let rows = options.rows || 0;
    let cols = options.cols || 0;
    let usedLocked = false;

    const locked = options.lockedBox;
    if (
      locked &&
      locked.imgW === w &&
      locked.imgH === h &&
      (!rows || rows === locked.rows) &&
      (!cols || cols === locked.cols)
    ) {
      box = {
        bx0: locked.bx0,
        by0: locked.by0,
        bx1: locked.bx1,
        by1: locked.by1,
        bw: locked.bx1 - locked.bx0,
        bh: locked.by1 - locked.by0,
        frame: locked.frame || null
      };
      rows = locked.rows;
      cols = locked.cols;
      usedLocked = true;
    }

    if (!box) {
      const frame = detectOuterFrame(data, w, h, bg);
      if (frame) {
        box = findTileBoundsFromFrame(data, w, h, frame, bg);
      } else {
        box = findFallbackBoardBox(data, w, h, bg);
      }
    }

    if (!box || box.bw < 80 || box.bh < 80) {
      return {
        ok: false,
        error: 'Không phát hiện được bàn chơi Pokemon/Pikachu trong ảnh. Hãy thử chụp rõ khung bàn cờ hoặc dùng "✂️ Cắt vùng game".'
      };
    }

    if (!rows || !cols) {
      const dim = detectGridDimensions(data, w, h, box, bg);
      rows = dim.rows;
      cols = dim.cols;
    }

    const cw = box.bw / cols;
    const ch = box.bh / rows;
    const fullBox = {
      ...box,
      cw,
      ch,
      rows,
      cols,
      imgW: w,
      imgH: h
    };

    // Extract features for all cells
    const occupiedTiles = [];
    const cellFeatures = Array.from({ length: rows }, () => new Array(cols).fill(null));
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const feat = extractCellFeature(data, w, h, fullBox, r, c);
        cellFeatures[r][c] = feat;
        if (feat.occupied) occupiedTiles.push(feat);
      }
    }

    // If lockedBox found 0 tiles, check whether the board moved elsewhere on screen
    // vs. genuinely cleared all tiles in place.
    if (usedLocked && occupiedTiles.length === 0) {
      const retry = analyzePokemonImage(imageData, {
        ...options,
        lockedBox: null
      });
      if (retry && retry.ok && retry.occupiedCount >= 2) {
        return retry;
      }
      // Board genuinely cleared to 0 tiles in place!
    }

    const { clusters, oddCount } = clusterTiles(occupiedTiles, options.prevPrototypes || null);

    // Build 2D grid of class IDs (0 = empty, 1..K = icon class ID)
    const grid = Array.from({ length: rows }, () => new Array(cols).fill(0));
    const classMap = {};
    const prototypes = [];
    for (const cl of clusters) {
      classMap[cl.id] = {
        id: cl.id,
        count: cl.count,
        color: cl.color,
        fgHex: rgbToHex(cl.proto.fgRgb),
        exemplar: {
          r: cl.proto.exemplar.r,
          c: cl.proto.exemplar.c,
          rect: cl.proto.exemplar.rect
        }
      };
      prototypes.push({
        id: cl.id,
        delta: cl.proto.delta,
        mag: cl.proto.mag
      });
      for (const m of cl.members) {
        grid[m.r][m.c] = cl.id;
      }
    }

    const warnings = [];
    if (occupiedTiles.length === 0) {
      warnings.push('Bàn chơi đã trống hoàn toàn hoặc chưa phát hiện được ô hình nào.');
    } else if (oddCount > 0) {
      warnings.push(`Có ${oddCount} nhóm hình đang bị lẻ (có thể do chuột hoặc hiệu ứng che khuất).`);
    }

    return {
      ok: occupiedTiles.length >= 2,
      cleared: occupiedTiles.length === 0 && usedLocked,
      rows,
      cols,
      box: fullBox,
      grid,
      occupiedCount: occupiedTiles.length,
      typeCount: clusters.length,
      oddCount,
      classMap,
      prototypes,
      usedLocked,
      warnings
    };
  }

  return {
    CLASS_COLORS,
    analyzePokemonImage,
    tileDistance
  };
});
