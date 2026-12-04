/**
 * auto_detect.js - Automatic Full-Tab Game Viewport Locator & 5-Game Auto-Identifier
 * Enables sharing an entire browser tab in Live Capture with ZERO manual cropping or manual game switching:
 *  1. Extracts candidate game stages/cards inside any full browser tab (dark/light pages, navbars, sidebars).
 *  2. Probes all 5 games' Vision engines using strict structural invariants to identify the active game.
 *  3. Computes a clean, tight crop rectangle around the detected board/tubes/pieces for crisp HUD & fast tracking.
 *
 * Works in Browser and Node.js. Zero external dependencies.
 */

(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(root);
  } else {
    root.PuzzleAutoDetect = factory(root);
  }
})(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';

  function getVisions() {
    if (typeof module === 'object' && module.exports) {
      return {
        game1: require('./jigsaw_vision.js'),
        game2: require('./vision.js'),
        game3: require('./unblock_vision.js'),
        game4: require('./line98_vision.js'),
        game5: require('./sokoban_vision.js'),
        game6: require('./pokemon_vision.js'),
        game7: require('./memory_vision.js')
      };
    }
    return {
      game1: root.JigsawVision || null,
      game2: root.WaterSortVision || null,
      game3: root.UnblockVision || null,
      game4: root.Line98Vision || null,
      game5: root.SokobanVision || null,
      game6: root.PokemonVision || null,
      game7: root.MemoryVision || null
    };
  }

  function clampRect(rect, W, H) {
    const x = Math.max(0, Math.min(W - 2, Math.round(rect.x)));
    const y = Math.max(0, Math.min(H - 2, Math.round(rect.y)));
    const x2 = Math.max(x + 2, Math.min(W, Math.round(rect.x + rect.w)));
    const y2 = Math.max(y + 2, Math.min(H, Math.round(rect.y + rect.h)));
    return { x, y, w: x2 - x, h: y2 - y };
  }

  function rectIoU(a, b) {
    const ix0 = Math.max(a.x, b.x);
    const iy0 = Math.max(a.y, b.y);
    const ix1 = Math.min(a.x + a.w, b.x + b.w);
    const iy1 = Math.min(a.y + a.h, b.y + b.h);
    const iw = Math.max(0, ix1 - ix0);
    const ih = Math.max(0, iy1 - iy0);
    const inter = iw * ih;
    const union = a.w * a.h + b.w * b.h - inter;
    return union > 0 ? inter / union : 0;
  }

  // Fast sub-ImageData slice (works identically in Browser and Node.js without needing DOM canvas!)
  function sliceImageData(src, rect) {
    const r = clampRect(rect, src.width, src.height);
    if (r.x === 0 && r.y === 0 && r.w === src.width && r.h === src.height) {
      return { imageData: src, rect: r };
    }
    const sw = src.width;
    const sData = src.data;
    const out = new Uint8ClampedArray(r.w * r.h * 4);
    const rowBytes = r.w * 4;
    for (let dy = 0; dy < r.h; dy++) {
      const srcStart = ((r.y + dy) * sw + r.x) * 4;
      out.set(sData.subarray(srcStart, srcStart + rowBytes), dy * rowBytes);
    }
    return { imageData: { width: r.w, height: r.h, data: out }, rect: r };
  }

  // --- Stage 1: Automatic Candidate Game Stage / Viewport Extraction ---

  function extractCandidateRegions(imageData) {
    const W = imageData.width;
    const H = imageData.height;
    const data = imageData.data;

    // Downsample to ~320px max dim for ultra-fast layout analysis (~2-4ms)
    const scale = Math.min(1, 320 / Math.max(W, H));
    const sw = Math.max(16, Math.round(W * scale));
    const sh = Math.max(16, Math.round(H * scale));
    const luma = new Uint8Array(sw * sh);
    const darkMask = new Uint8Array(sw * sh);
    const satMask = new Uint8Array(sw * sh);

    let darkTotal = 0;
    for (let y = 0; y < sh; y++) {
      const oy = Math.min(H - 1, Math.floor(y / scale));
      const rowOff = oy * W * 4;
      const dRow = y * sw;
      for (let x = 0; x < sw; x++) {
        const ox = Math.min(W - 1, Math.floor(x / scale));
        const p = rowOff + ox * 4;
        const r = data[p], g = data[p + 1], b = data[p + 2];
        const l = (r * 77 + g * 150 + b * 29) >> 8;
        luma[dRow + x] = l;
        if (l < 88) {
          darkMask[dRow + x] = 1;
          darkTotal++;
        }
        const mx = r > g ? (r > b ? r : b) : (g > b ? g : b);
        const mn = r < g ? (r < b ? r : b) : (g < b ? g : b);
        if (mx > 95 && (mx - mn) > 36) satMask[dRow + x] = 1;
      }
    }

    const candidates = [];
    const addCandidate = (rect, label) => {
      const c = clampRect(rect, W, H);
      if (c.w < Math.min(W, H) * 0.28 || c.h < Math.min(W, H) * 0.28) return;
      for (const prev of candidates) {
        if (rectIoU(prev, c) > 0.86) return;
      }
      candidates.push({ ...c, label });
    };

    // 1. Dark Game Stage inside Lighter Webpage (e.g., white/light browser page with embedded dark game canvas)
    const darkFrac = darkTotal / (sw * sh);
    if (darkFrac > 0.14 && darkFrac < 0.88) {
      // Dilate dark mask by 2px so bright pieces/balls/tubes inside dark stage stay connected
      const dil = new Uint8Array(sw * sh);
      for (let y = 0; y < sh; y++) {
        const y0 = Math.max(0, y - 2), y1 = Math.min(sh - 1, y + 2);
        for (let x = 0; x < sw; x++) {
          if (!darkMask[y * sw + x]) continue;
          const x0 = Math.max(0, x - 2), x1 = Math.min(sw - 1, x + 2);
          for (let ny = y0; ny <= y1; ny++) {
            const ro = ny * sw;
            for (let nx = x0; nx <= x1; nx++) dil[ro + nx] = 1;
          }
        }
      }

      const vis = new Uint8Array(sw * sh);
      const q = new Int32Array(sw * sh);
      let bestBox = null, bestArea = 0;

      for (let y = 0; y < sh; y++) {
        for (let x = 0; x < sw; x++) {
          const st = y * sw + x;
          if (!dil[st] || vis[st]) continue;
          let head = 0, tail = 0;
          vis[st] = 1; q[tail++] = st;
          let minX = x, maxX = x, minY = y, maxY = y;
          while (head < tail) {
            const cur = q[head++];
            const cy = (cur / sw) | 0;
            const cx = cur - cy * sw;
            if (cx < minX) minX = cx;
            if (cx > maxX) maxX = cx;
            if (cy < minY) minY = cy;
            if (cy > maxY) maxY = cy;
            if (cx > 0 && dil[cur - 1] && !vis[cur - 1]) { vis[cur - 1] = 1; q[tail++] = cur - 1; }
            if (cx + 1 < sw && dil[cur + 1] && !vis[cur + 1]) { vis[cur + 1] = 1; q[tail++] = cur + 1; }
            if (cy > 0 && dil[cur - sw] && !vis[cur - sw]) { vis[cur - sw] = 1; q[tail++] = cur - sw; }
            if (cy + 1 < sh && dil[cur + sw] && !vis[cur + sw]) { vis[cur + sw] = 1; q[tail++] = cur + sw; }
          }
          const bw = maxX - minX + 1;
          const bh = maxY - minY + 1;
          const ar = Math.max(bw, bh) / Math.min(bw, bh);
          if (bw >= sw * 0.25 && bh >= sh * 0.30 && ar <= 2.4 && tail > bestArea) {
            bestArea = tail;
            bestBox = { minX, maxX, minY, maxY };
          }
        }
      }

      if (bestBox) {
        // Trim thin navbar/footer tails where dark density < 38%
        let { minX, maxX, minY, maxY } = bestBox;
        const bw0 = maxX - minX + 1, bh0 = maxY - minY + 1;
        while (minY < maxY - 10) {
          let cnt = 0;
          for (let x = minX; x <= maxX; x++) if (darkMask[minY * sw + x]) cnt++;
          if (cnt / bw0 >= 0.38) break;
          minY++;
        }
        while (maxY > minY + 10) {
          let cnt = 0;
          for (let x = minX; x <= maxX; x++) if (darkMask[maxY * sw + x]) cnt++;
          if (cnt / bw0 >= 0.38) break;
          maxY--;
        }
        while (minX < maxX - 10) {
          let cnt = 0;
          for (let y = minY; y <= maxY; y++) if (darkMask[y * sw + minX]) cnt++;
          if (cnt / bh0 >= 0.38) break;
          minX++;
        }
        while (maxX > minX + 10) {
          let cnt = 0;
          for (let y = minY; y <= maxY; y++) if (darkMask[y * sw + maxX]) cnt++;
          if (cnt / bh0 >= 0.38) break;
          maxX--;
        }
        addCandidate({
          x: minX / scale,
          y: minY / scale,
          w: (maxX - minX + 1) / scale,
          h: (maxY - minY + 1) / scale
        }, 'dark-stage');
      }
    }

    // 2. Framed Game Card / Container inside Dark or Mixed Webpage (vertical + horizontal border edge peaks)
    const xEdge = new Float32Array(sw);
    const yEdge = new Float32Array(sh);
    for (let y = 2; y < sh - 2; y++) {
      const ro = y * sw;
      for (let x = 2; x < sw - 2; x++) {
        const l = luma[ro + x];
        // Thin border or container step edge
        const dh = Math.abs(l - luma[ro + x - 2]) + Math.abs(l - luma[ro + x + 2]);
        const dv = Math.abs(l - luma[(y - 2) * sw + x]) + Math.abs(l - luma[(y + 2) * sw + x]);
        if (dh > 22) xEdge[x] += 1;
        if (dv > 22) yEdge[y] += 1;
      }
    }

    const extractPeaks = (arr, minCnt, maxKeep) => {
      const runs = [];
      for (let i = 1; i < arr.length - 1; i++) {
        if (arr[i] < minCnt) continue;
        if (runs.length && i <= runs[runs.length - 1].end + 3) {
          const cur = runs[runs.length - 1];
          cur.end = i;
          if (arr[i] > cur.val) { cur.val = arr[i]; cur.idx = i; }
        } else {
          runs.push({ start: i, end: i, idx: i, val: arr[i] });
        }
      }
      if (runs.length > maxKeep) {
        runs.sort((a, b) => b.val - a.val);
        runs.length = maxKeep;
        runs.sort((a, b) => a.idx - b.idx);
      }
      return runs.map((r) => r.idx);
    };

    const minDimS = Math.min(sw, sh);
    const px = extractPeaks(xEdge, minDimS * 0.28, 16);
    const py = extractPeaks(yEdge, minDimS * 0.28, 16);

    if (px.length >= 2 && py.length >= 2) {
      let bestCard = null, bestCardScore = -1e9;

      const edgeCov = (fixed, a, b, isV) => {
        const span = b - a;
        const M = 28;
        let hit = 0;
        for (let i = 0; i < M; i++) {
          const pos = Math.round(a + (0.04 + 0.92 * (i / (M - 1))) * span);
          let ok = false;
          for (let d = -1; d <= 1; d++) {
            const c = fixed + d;
            if (isV) {
              if (c >= 2 && c < sw - 2) {
                const l = luma[pos * sw + c];
                if (Math.abs(l - luma[pos * sw + c - 2]) + Math.abs(l - luma[pos * sw + c + 2]) > 20) { ok = true; break; }
              }
            } else {
              if (c >= 2 && c < sh - 2) {
                const l = luma[c * sw + pos];
                if (Math.abs(l - luma[(c - 2) * sw + pos]) + Math.abs(l - luma[(c + 2) * sw + pos]) > 20) { ok = true; break; }
              }
            }
          }
          if (ok) hit++;
        }
        return hit / M;
      };

      for (let i = 0; i < px.length; i++) {
        for (let j = i + 1; j < px.length; j++) {
          const x0 = px[i], x1 = px[j];
          const bw = x1 - x0;
          if (bw < minDimS * 0.34) continue;
          for (let k = 0; k < py.length; k++) {
            for (let l = k + 1; l < py.length; l++) {
              const y0 = py[k], y1 = py[l];
              const bh = y1 - y0;
              if (bh < minDimS * 0.34) continue;
              const areaFrac = (bw * bh) / (sw * sh);
              if (areaFrac > 0.92 || areaFrac < 0.14) continue;
              const ar = Math.max(bw, bh) / Math.min(bw, bh);
              if (ar > 2.1) continue;

              const cL = edgeCov(x0, y0, y1, true);
              const cR = edgeCov(x1, y0, y1, true);
              const cT = edgeCov(y0, x0, x1, false);
              const cB = edgeCov(y1, x0, x1, false);
              if (cL < 0.72 || cR < 0.62 || cT < 0.72 || cB < 0.72) continue;

              // Prefer dark-themed game card interior containing colorful game elements
              let dCnt = 0, sCnt = 0, tot = 0;
              const stX = Math.max(1, Math.floor(bw / 16));
              const stY = Math.max(1, Math.floor(bh / 16));
              for (let yy = y0 + 2; yy < y1 - 2; yy += stY) {
                for (let xx = x0 + 2; xx < x1 - 2; xx += stX) {
                  tot++;
                  if (darkMask[yy * sw + xx]) dCnt++;
                  if (satMask[yy * sw + xx]) sCnt++;
                }
              }
              const darkRatio = tot ? dCnt / tot : 0;
              const satRatio = tot ? sCnt / tot : 0;
              if (darkRatio < 0.30) continue;

              const covAvg = (cL + cR + cT + cB) / 4;
              const sc = covAvg * 110 + darkRatio * 40 + Math.min(0.45, satRatio) * 65 + areaFrac * 150;
              if (sc > bestCardScore) {
                bestCardScore = sc;
                bestCard = { x0, y0, x1, y1 };
              }
            }
          }
        }
      }

      if (bestCard) {
        // Add ~2.5 thumbnail-px margin so downsampling quantization never clips a card's outer border!
        const qPad = Math.max(8, Math.round(2.5 / scale));
        addCandidate({
          x: bestCard.x0 / scale - qPad,
          y: bestCard.y0 / scale - qPad,
          w: (bestCard.x1 - bestCard.x0) / scale + qPad * 2,
          h: (bestCard.y1 - bestCard.y0) / scale + qPad * 2
        }, 'framed-card');

        // Also check if there is a top HUD bar inside this card (between 4%..16% of card height)
        const cardH = bestCard.y1 - bestCard.y0;
        for (const hy of py) {
          if (hy > bestCard.y0 + cardH * 0.035 && hy < bestCard.y0 + cardH * 0.16) {
            if (edgeCov(hy, bestCard.x0, bestCard.x1, false) >= 0.70) {
              addCandidate({
                x: bestCard.x0 / scale - qPad,
                y: hy / scale,
                w: (bestCard.x1 - bestCard.x0) / scale + qPad * 2,
                h: (bestCard.y1 - hy) / scale + qPad
              }, 'framed-card-body');
              break;
            }
          }
        }
      }
    }

    // 3. Navbar-stripped central playfield (take the FIRST top divider in 4%..18% so we never clip a board's top border)
    let topNavY = 0;
    for (const hy of py) {
      if (hy >= sh * 0.04 && hy <= sh * 0.18 && yEdge[hy] >= sw * 0.55) {
        topNavY = hy;
        break;
      }
    }
    if (topNavY > 0) {
      addCandidate({
        x: 0,
        y: topNavY / scale,
        w: W,
        h: H - topNavY / scale
      }, 'below-navbar');
    }

    // 4. Full Frame (always tested!)
    candidates.push({ x: 0, y: 0, w: W, h: H, label: 'full-frame' });

    return candidates;
  }

  // --- Stage 2: Strict Per-Game Probing & Tight Board-Box Computation ---

  function makeTightRect(parentRect, relX0, relY0, relX1, relY1, padL, padT, padR, padB, fullW, fullH) {
    // Clamp strictly inside parentRect so tightRect never spills into surrounding light/white browser chrome!
    const minX = parentRect.x;
    const minY = parentRect.y;
    const maxX = parentRect.x + parentRect.w;
    const maxY = parentRect.y + parentRect.h;
    const absX0 = Math.max(minX, Math.round(parentRect.x + relX0 - padL));
    const absY0 = Math.max(minY, Math.round(parentRect.y + relY0 - padT));
    const absX1 = Math.min(maxX, Math.round(parentRect.x + relX1 + padR));
    const absY1 = Math.min(maxY, Math.round(parentRect.y + relY1 + padB));
    return clampRect({ x: absX0, y: absY0, w: Math.max(2, absX1 - absX0), h: Math.max(2, absY1 - absY0) }, fullW, fullH);
  }

  function probeSingleGame(gameId, subImg, region, fullW, fullH, visions) {
    const mod = visions[gameId];
    if (!mod) return null;

    if (gameId === 'game4') {
      // Line 98: unique 9x9 checkerboard + circular big/small balls
      const det = mod.analyzeLine98Image(subImg, { gridSize: 9 });
      if (!det || !det.ok || !det.box) return null;
      const chSc = det.box.checkerScore || 0;
      if (chSc < 4.0) return null;
      if (det.bigCount < 3 || det.bigCount > 79 || det.smallCount > 6) return null;
      const b = det.box;
      const pad = Math.max(12, Math.round(b.bw * 0.035));
      const tightRect = makeTightRect(region, b.x0, b.y0, b.x1, b.y1, pad, pad, pad, pad, fullW, fullH);
      const confidence = Math.min(100, 72 + chSc * 1.4 + Math.min(20, det.bigCount * 0.6) + (det.smallCount > 0 && det.smallCount <= 3 ? 10 : 0));
      return { gameId, matched: true, confidence, tightRect, region, det };
    }

    if (gameId === 'game3') {
      // Unblock Matrix: unique ridge-detected neon square frame + red target block + >=4 length-2/3 bars
      const det = mod.analyzeUnblockImage(subImg, { gridSize: 6 });
      if (!det || !det.ok || !det.frame) return null;
      if (!det.frame.frameDetected) return null;
      if (det.warnings && det.warnings.length > 0) return null;
      if (!det.blocks || det.blocks.length < 4) return null;
      const hasTarget = det.blocks.some((b) => b.isTarget && b.length >= 2 && b.length <= 3);
      const allValidLen = det.blocks.every((b) => b.length >= 2 && b.length <= 4);
      if (!hasTarget || !allValidLen) return null;
      const f = det.frame;
      const pad = Math.max(14, Math.round(f.bw * 0.04));
      const padR = Math.max(24, Math.round(f.bw * 0.14)); // keep EXIT >>> visible on right!
      const tightRect = makeTightRect(region, f.bx0, f.by0, f.bx1, f.by1, pad, pad, padR, pad, fullW, fullH);
      const confidence = Math.min(100, 82 + Math.min(18, det.blocks.length * 1.5));
      return { gameId, matched: true, confidence, tightRect, region, det };
    }

    if (gameId === 'game5') {
      // Sokoban (Đẩy Thùng): brick walls + 1 cyan player + K orange/green boxes == K green goals
      const det = mod.analyzeSokobanImage(subImg, {});
      if (!det || !det.ok || !det.box) return null;
      if (det.warnings && det.warnings.length > 0) return null;
      if (det.playerCount !== 1) return null;
      if (det.boxCount < 1 || det.boxCount !== det.goalCount) return null;
      if ((det.wallCount || 0) < 12) return null;
      const b = det.box;
      const pad = Math.max(16, Math.round(Math.min(b.bw, b.bh) * 0.06));
      const tightRect = makeTightRect(region, b.x0, b.y0, b.x1, b.y1, pad, pad, pad, pad, fullW, fullH);
      const confidence = Math.min(100, 80 + Math.min(12, det.boxCount * 3) + Math.min(8, (det.wallCount || 0) * 0.25));
      return { gameId, matched: true, confidence, tightRect, region, det };
    }

    if (gameId === 'game2') {
      // Water Sort: >=4 uniform vertical tubes + >=2 distinct CIELAB colors + exact capacity balance (0 warnings)
      const det = mod.analyzeImage(subImg, { capacity: 4 });
      if (!det || !det.ok || !det.boxes) return null;
      if (det.warnings && det.warnings.length > 0) return null;
      if (det.boxes.length < 4 || det.palette.length < 2) return null;
      if (det.diagnostics && det.diagnostics.minInterDist < 10) return null;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const b of det.boxes) {
        if (b.x0 < x0) x0 = b.x0;
        if (b.y0 < y0) y0 = b.y0;
        if (b.x1 > x1) x1 = b.x1;
        if (b.y1 > y1) y1 = b.y1;
      }
      const padX = Math.max(24, Math.round((x1 - x0) * 0.10));
      const padY = Math.max(24, Math.round((y1 - y0) * 0.14));
      const tightRect = makeTightRect(region, x0, y0, x1, y1, padX, padY, padX, padY, fullW, fullH);
      const confidence = Math.min(100, 78 + Math.min(14, det.boxes.length) + Math.min(8, det.palette.length));
      return { gameId, matched: true, confidence, tightRect, region, det };
    }

    if (gameId === 'game1') {
      // Jigsaw Shift: exact RxC interlocking pieces (4 corners + flat borders + tab/blank parity)
      const det = mod.analyzeJigsawImage(subImg);
      if (!det || !det.ok || !det.shapeConsistent) return null;
      if (!det.pieces || det.pieces.length < 9 || det.R < 3 || det.C < 3) return null;
      let sumH = 0, sumV = 0;
      for (const p of det.pieces) {
        sumH += p.e.R + p.e.L;
        sumV += p.e.T + p.e.B;
      }
      if (sumH !== 0 || sumV !== 0) return null;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const p of det.pieces) {
        if (p.xL < x0) x0 = p.xL;
        if (p.yT < y0) y0 = p.yT;
        if (p.xR > x1) x1 = p.xR;
        if (p.yB > y1) y1 = p.yB;
      }
      const padX = Math.max(20, Math.round((det.pitchX || 60) * 0.55));
      const padY = Math.max(20, Math.round((det.pitchY || 60) * 0.55));
      const tightRect = makeTightRect(region, x0, y0, x1, y1, padX, padY, padX, padY, fullW, fullH);
      const confidence = Math.min(100, 86 + Math.min(14, det.pieces.length * 0.4));
      return { gameId, matched: true, confidence, tightRect, region, det };
    }

    if (gameId === 'game7') {
      // Memory Match (Lật Thẻ): grid of >= 12 cards with strong card-back or built-in icon template hits
      const det = mod.analyzeMemoryImage(subImg, {});
      if (!det || !det.ok || !det.box || !det.cells) return null;
      if (det.totalCards < 12) return null;
      let strongBacks = 0;
      let strongKnown = 0;
      for (let r = 0; r < det.rows; r++) {
        for (let c = 0; c < det.cols; c++) {
          const cell = det.cells[r][c];
          if (!cell) continue;
          if (cell.state === 'back' && cell.dBack < 0.58) strongBacks++;
          if (cell.isKnownTemplate && cell.bestIconDist <= 0.30) strongKnown++;
        }
      }
      const solidCount = strongBacks + strongKnown;
      if (solidCount < Math.max(4, Math.floor(det.totalCards * 0.25))) return null;
      const b = det.box;
      const pad = Math.max(14, Math.round(Math.min(b.bw, b.bh) * 0.045));
      const tightRect = makeTightRect(region, b.x0, b.y0, b.x1, b.y1, pad, pad, pad, pad, fullW, fullH);
      // Score strongly rewards full board coverage (e.g. 8x5=40 cards beats a clipped 6x3=18 sub-crop!)
      const unknownPenalty = (det.counts && det.counts.unknownIcon ? det.counts.unknownIcon * 1.2 : 0);
      const confidence = Math.min(
        100,
        74 + Math.min(16, (solidCount / det.totalCards) * 16) + Math.min(14, det.totalCards * 0.35) - unknownPenalty
      );
      return { gameId, matched: true, confidence, itemCount: solidCount, tightRect, region, det };
    }

    if (gameId === 'game6') {
      // Pokemon / Pikachu (Onet Connect): framed R x C tile grid with even-parity icon clusters
      const det = mod.analyzePokemonImage(subImg, {});
      if (!det || !det.ok || !det.box) return null;
      if (det.rows < 4 || det.cols < 6) return null;
      if (det.occupiedCount < 8 || det.typeCount < 4) return null;
      if (det.oddCount > 0) return null;
      if (!det.box.frame) return null;
      const f = det.box.frame;
      const fx0 = f.x0 !== undefined ? f.x0 : det.box.bx0;
      const fy0 = f.y0 !== undefined ? f.y0 : det.box.by0;
      const fx1 = f.x1 !== undefined ? f.x1 : det.box.bx1;
      const fy1 = f.y1 !== undefined ? f.y1 : det.box.by1;
      // Keep clean dark margin around outer rounded frame (clamped strictly inside region so no white margin enters!)
      const pad = Math.max(10, Math.round(Math.min(det.box.bw, det.box.bh) * 0.03));
      const tightRect = makeTightRect(region, fx0, fy0, fx1, fy1, pad, pad, pad, pad, fullW, fullH);
      const confidence = Math.min(100, 78 + Math.min(12, det.typeCount * 0.6) + Math.min(10, det.occupiedCount * 0.11));
      return { gameId, matched: true, confidence, itemCount: det.occupiedCount, tightRect, region, det };
    }

    return null;
  }

  // --- Stage 3: Public APIs for Live Capture ---

  function isBetterHit(cand, best) {
    if (!best) return true;
    if (cand.gameId === best.gameId) {
      // For the same game across regions, strongly prefer the region that captures MORE valid items (avoid clipped sub-crops!)
      const cItems = cand.itemCount || 0;
      const bItems = best.itemCount || 0;
      if (cItems !== bItems && Math.abs(cand.confidence - best.confidence) < 6) {
        return cItems > bItems;
      }
    }
    return cand.confidence > best.confidence;
  }

  /**
   * Auto-locate the game viewport for a specific gameId inside a full browser tab.
   */
  function findBestRegionForGame(imageData, gameId, opts = {}) {
    const visions = getVisions();
    const W = imageData.width;
    const H = imageData.height;

    // Fast path: check cached hintRect first if provided
    if (opts.hintRect) {
      const sliced = sliceImageData(imageData, opts.hintRect);
      const hit = probeSingleGame(gameId, sliced.imageData, sliced.rect, W, H, visions);
      if (hit) return hit;
    }

    const regions = extractCandidateRegions(imageData);
    let best = null;
    for (const region of regions) {
      const sliced = sliceImageData(imageData, region);
      const hit = probeSingleGame(gameId, sliced.imageData, sliced.rect, W, H, visions);
      if (hit && isBetterHit(hit, best)) {
        best = hit;
      }
    }
    return best;
  }

  /**
   * Automatically identify WHICH of the 7 games is on screen AND locate its exact crop region!
   */
  function detectGameAndRegion(imageData, opts = {}) {
    const visions = getVisions();
    const W = imageData.width;
    const H = imageData.height;
    const preferred = opts.preferredGameId || null;

    // 1. Ultra-fast sticky path: if we already have an active game + cached region, try it first!
    if (preferred && opts.hintRect) {
      const sliced = sliceImageData(imageData, opts.hintRect);
      const hit = probeSingleGame(preferred, sliced.imageData, sliced.rect, W, H, visions);
      if (hit && hit.confidence >= 80) return hit;
    }

    const regions = extractCandidateRegions(imageData);
    // Probe order: fastest & most structurally distinctive first so full-tab scan stays snappy (<150ms)
    const fastGames = new Set(['game4', 'game3', 'game5', 'game7']);
    const baseOrder = ['game4', 'game3', 'game5', 'game7', 'game2', 'game6', 'game1'];
    const order = (preferred && fastGames.has(preferred))
      ? [preferred, ...baseOrder.filter((g) => g !== preferred)]
      : baseOrder;

    // Slice each candidate region once
    const slicedRegions = regions.map((r) => sliceImageData(imageData, r));

    // Full multi-game scan: once a game hits >= 90 confidence, finish checking all regions for THAT game
    // (so a clipped sub-crop never beats the full board!) and then return immediately!
    let best = null;
    for (const gid of order) {
      let gameBest = null;
      for (const s of slicedRegions) {
        const hit = probeSingleGame(gid, s.imageData, s.rect, W, H, visions);
        if (hit && isBetterHit(hit, gameBest)) {
          gameBest = hit;
        }
      }
      if (gameBest && isBetterHit(gameBest, best)) {
        best = gameBest;
        if (best.confidence >= 90) return best;
      }
    }

    return best;
  }

  return {
    extractCandidateRegions,
    findBestRegionForGame,
    detectGameAndRegion,
    sliceImageData
  };
});
