/**
 * sokoban_vision.js - Automatic Sokoban (Đẩy Thùng) Board, Grid Size (RxC), and Tile Detector
 * Automatically detects outer brick frame (ignoring top HUD), infers exact square-cell grid R x C,
 * classifies Walls (#), Floor ( ), Orange Boxes ($), Green Boxes on Goals (*), Empty Goals (.),
 * Cyan Player (@), and auto-infers hidden goal under player (+) when boxes == goals + 1.
 * Works in Browser (Canvas ImageData) and Node.js. Zero external dependencies.
 */

(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.SokobanVision = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function median(arr) {
    if (!arr.length) return 0;
    const s = arr.slice().sort((a, b) => a - b);
    return s[s.length >> 1];
  }

  function luma(rgb) {
    return (rgb[0] + rgb[1] + rgb[2]) / 3;
  }

  function analyzeSokobanImage(imageData, options = {}) {
    const w = imageData.width;
    const h = imageData.height;
    const data = imageData.data;

    const getPx = (x, y) => {
      const cx = Math.max(0, Math.min(w - 1, Math.round(x)));
      const cy = Math.max(0, Math.min(h - 1, Math.round(y)));
      const p = (cy * w + cx) * 4;
      return [data[p], data[p + 1], data[p + 2]];
    };

    // Helper: Palette-aware Connected-Component Board Locator (works even inside full browser tabs!)
    function locateBoardByComponents() {
      const scale = Math.min(1, 320 / Math.max(w, h));
      const sw = Math.max(1, Math.round(w * scale));
      const sh = Math.max(1, Math.round(h * scale));
      const rawMask = new Uint8Array(sw * sh);
      const objMask = new Uint8Array(sw * sh); // 1=brick, 2=orange box, 3=green goal/box, 4=cyan player

      for (let sy = 0; sy < sh; sy++) {
        const oy = Math.min(h - 1, Math.floor(sy / scale));
        for (let sx = 0; sx < sw; sx++) {
          const ox = Math.min(w - 1, Math.floor(sx / scale));
          const p = (oy * w + ox) * 4;
          const r = data[p], g = data[p + 1], b = data[p + 2];
          const sum = r + g + b;
          const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
          const idx = sy * sw + sx;

          if (r > 150 && (r - b) > 75) {
            rawMask[idx] = 1; objMask[idx] = 2; // orange crate
          } else if (b > 160 && g > 140 && r < 115 && (b - r) > 90) {
            rawMask[idx] = 1; objMask[idx] = 4; // cyan player
          } else if (g > 110 && (g - r) > 50 && b < 170) {
            rawMask[idx] = 1; objMask[idx] = 3; // green goal/crate
          } else if (sum >= 165 && sum <= 450 && (mx - mn) < 62 && b >= r - 10) {
            rawMask[idx] = 1; objMask[idx] = 1; // slate-gray brick wall
          }
        }
      }

      // Dilate slightly (radius 2) so mortar lines between adjacent bricks merge into 1 enclosed island
      const dil = new Uint8Array(sw * sh);
      for (let sy = 0; sy < sh; sy++) {
        const y0 = Math.max(0, sy - 2), y1 = Math.min(sh - 1, sy + 2);
        for (let sx = 0; sx < sw; sx++) {
          if (!rawMask[sy * sw + sx]) continue;
          const x0 = Math.max(0, sx - 2), x1 = Math.min(sw - 1, sx + 2);
          for (let ny = y0; ny <= y1; ny++) {
            const ro = ny * sw;
            for (let nx = x0; nx <= x1; nx++) dil[ro + nx] = 1;
          }
        }
      }

      const vis = new Uint8Array(sw * sh);
      const q = new Int32Array(sw * sh);
      const minSideS = Math.min(sw, sh) * 0.22;
      let bestComp = null;
      let bestScore = -1;

      for (let sy = 0; sy < sh; sy++) {
        for (let sx = 0; sx < sw; sx++) {
          const start = sy * sw + sx;
          if (!dil[start] || vis[start]) continue;
          let head = 0, tail = 0;
          vis[start] = 1; q[tail++] = start;
          let minX = sx, maxX = sx, minY = sy, maxY = sy;
          let brickPx = 0, orangePx = 0, greenPx = 0, cyanPx = 0;

          while (head < tail) {
            const cur = q[head++];
            const cy = (cur / sw) | 0;
            const cx = cur - cy * sw;
            if (cx < minX) minX = cx;
            if (cx > maxX) maxX = cx;
            if (cy < minY) minY = cy;
            if (cy > maxY) maxY = cy;
            const t = objMask[cur];
            if (t === 1) brickPx++;
            else if (t === 2) orangePx++;
            else if (t === 3) greenPx++;
            else if (t === 4) cyanPx++;

            if (cx > 0 && dil[cur - 1] && !vis[cur - 1]) { vis[cur - 1] = 1; q[tail++] = cur - 1; }
            if (cx + 1 < sw && dil[cur + 1] && !vis[cur + 1]) { vis[cur + 1] = 1; q[tail++] = cur + 1; }
            if (cy > 0 && dil[cur - sw] && !vis[cur - sw]) { vis[cur - sw] = 1; q[tail++] = cur - sw; }
            if (cy + 1 < sh && dil[cur + sw] && !vis[cur + sw]) { vis[cur + sw] = 1; q[tail++] = cur + sw; }
          }

          const cbw = maxX - minX + 1;
          const cbh = maxY - minY + 1;
          if (cbw < minSideS || cbh < minSideS) continue;
          const ar = Math.max(cbw, cbh) / Math.min(cbw, cbh);
          if (ar > 2.2) continue;

          // Count game objects (orange crates, green goals/crates, cyan player) INSIDE the brick ring's bbox!
          let inOrange = 0, inGreen = 0, inCyan = 0;
          for (let yy = minY; yy <= maxY; yy++) {
            const ro = yy * sw;
            for (let xx = minX; xx <= maxX; xx++) {
              const t = objMask[ro + xx];
              if (t === 2) inOrange++;
              else if (t === 3) inGreen++;
              else if (t === 4) inCyan++;
            }
          }
          const objKinds = (inOrange >= 6 ? 1 : 0) + (inGreen >= 4 ? 1 : 0) + (inCyan >= 6 ? 1 : 0);
          if (brickPx < cbw * cbh * 0.10 || objKinds < 2) continue;

          const score = brickPx + (inOrange + inGreen + inCyan) * 4 + objKinds * 500;
          if (score > bestScore) {
            bestScore = score;
            // Remove dilation padding (2px) and map back to full resolution
            const x0 = Math.max(0, Math.round((minX + 2) / scale));
            const y0 = Math.max(0, Math.round((minY + 2) / scale));
            const x1 = Math.min(w, Math.round((maxX - 1) / scale));
            const y1 = Math.min(h, Math.round((maxY - 1) / scale));
            bestComp = { bx0: x0, by0: y0, bx1: x1, by1: y1 };
          }
        }
      }
      return bestComp;
    }

    // 1. Estimate outer background luma from left/right margins
    const bgVals = [];
    const mx1 = Math.max(4, Math.round(w * 0.02));
    const mx2 = Math.min(w - 5, Math.round(w * 0.98));
    for (let y = Math.round(h * 0.15); y < Math.round(h * 0.85); y += 10) {
      bgVals.push(luma(getPx(mx1, y)));
      bgVals.push(luma(getPx(mx2, y)));
    }
    const bgLuma = median(bgVals);

    // Try palette-aware connected-component board locator first (handles full browser tabs cleanly!)
    let bx0 = -1, bx1 = -1, by0 = -1, by1 = -1;
    const compBox = locateBoardByComponents();
    if (compBox) {
      // Refine exact outer edges within +-12px around component box
      const padR = Math.max(8, Math.round(Math.min(w, h) * 0.015));
      const rx0 = Math.max(0, compBox.bx0 - padR);
      const rx1 = Math.min(w, compBox.bx1 + padR);
      const ry0 = Math.max(0, compBox.by0 - padR);
      const ry1 = Math.min(h, compBox.by1 + padR);
      const refW = rx1 - rx0, refH = ry1 - ry0;
      const xP = new Int32Array(w);
      const yP = new Int32Array(h);
      for (let y = ry0; y < ry1; y += 2) {
        const ro = y * w * 4;
        for (let x = rx0; x < rx1; x += 2) {
          const p = ro + x * 4;
          const r = data[p], g = data[p + 1], b = data[p + 2];
          const l = (r + g + b) / 3;
          if (l > 52 && l < 215) { xP[x] += 2; yP[y] += 2; }
        }
      }
      for (let x = rx0; x < rx1; x++) if (xP[x] > refH * 0.18) { bx0 = x; break; }
      for (let x = rx1 - 1; x >= rx0; x--) if (xP[x] > refH * 0.18) { bx1 = x + 1; break; }
      for (let y = ry0; y < ry1; y++) if (yP[y] > refW * 0.18) { by0 = y; break; }
      for (let y = ry1 - 1; y >= ry0; y--) if (yP[y] > refW * 0.18) { by1 = y + 1; break; }
    }

    // Fallback: original HUD-skip + bright projection (for tightly cropped screenshots)
    if (bx0 < 0 || by0 < 0 || bx1 - bx0 < Math.min(w, h) * 0.22 || by1 - by0 < Math.min(w, h) * 0.22) {
      let yStart = Math.round(h * 0.015);
      const hudX0 = Math.round(w * 0.10);
      const hudX1 = Math.round(w * 0.90);
      for (let y = Math.round(h * 0.025); y < Math.round(h * 0.14); y++) {
        let bright = 0, gap = 0, tot = 0;
        for (let x = hudX0; x < hudX1; x += 4) {
          tot++;
          if (luma(getPx(x, y)) > bgLuma + 16) bright++;
          if (luma(getPx(x, y + 6)) < bgLuma + 12) gap++;
        }
        if (tot > 0 && bright / tot > 0.72 && gap / tot > 0.72) {
          yStart = y + 8;
        }
      }

      const xLoM = Math.round(w * 0.025);
      const xHiM = Math.round(w * 0.975);
      const yHiM = Math.round(h * 0.985);
      const xProj = new Int32Array(w);
      const yProj = new Int32Array(h);

      for (let y = yStart; y < yHiM; y += 2) {
        const ro = y * w * 4;
        for (let x = xLoM; x < xHiM; x += 2) {
          const p = ro + x * 4;
          const l = (data[p] + data[p + 1] + data[p + 2]) / 3;
          if (l > bgLuma + 28) {
            xProj[x] += 2;
            yProj[y] += 2;
          }
        }
      }

      bx0 = -1; bx1 = -1; by0 = -1; by1 = -1;
      for (let x = xLoM; x < xHiM; x++) if (xProj[x] > h * 0.14) { bx0 = x; break; }
      for (let x = xHiM - 1; x >= xLoM; x--) if (xProj[x] > h * 0.14) { bx1 = x + 1; break; }
      for (let y = yStart; y < yHiM; y++) if (yProj[y] > w * 0.14) { by0 = y; break; }
      for (let y = yHiM - 1; y >= yStart; y--) if (yProj[y] > w * 0.14) { by1 = y + 1; break; }
    }

    if (bx0 < 0 || by0 < 0 || bx1 - bx0 < Math.min(w, h) * 0.22 || by1 - by0 < Math.min(w, h) * 0.22) {
      return {
        ok: false,
        error: 'Không phát hiện được khung màn chơi Đẩy Thùng trong ảnh. Hãy chụp rõ vùng tường gạch và các thùng.'
      };
    }

    const bw = bx1 - bx0;
    const bh = by1 - by0;

    // 4. Auto-detect grid dimensions (R, C) unless explicitly overridden
    let R = options.rows || 0;
    let C = options.cols || 0;
    let bestSeamScore = 0;

    if (!R || !C) {
      let bestRC = null;
      let bestSc = -1e9;
      for (let candC = 5; candC <= 16; candC++) {
        const cw = bw / candC;
        const candR = Math.round(bh / cw);
        if (candR < 4 || candR > 16) continue;
        const ch = bh / candR;
        const sqErr = Math.abs(cw - ch) / Math.max(cw, ch);
        if (sqErr > 0.065) continue;

        // Vertical dark seams between adjacent tiles along top & bottom wall rows
        let vSum = 0, vCnt = 0;
        for (let k = 1; k < candC; k++) {
          const sx = bx0 + k * cw;
          let dSum = 0;
          const ysProbe = [by0 + ch * 0.35, by0 + ch * 0.65, by1 - ch * 0.35, by1 - ch * 0.65];
          for (const yr of ysProbe) {
            let sMin = 255;
            for (let dx = -2; dx <= 2; dx++) {
              const v = luma(getPx(sx + dx, yr));
              if (v < sMin) sMin = v;
            }
            const inAvg = 0.5 * (luma(getPx(sx - cw * 0.25, yr)) + luma(getPx(sx + cw * 0.25, yr)));
            dSum += (inAvg - sMin);
          }
          vSum += dSum / ysProbe.length;
          vCnt++;
        }

        // Horizontal dark seams along left & right wall columns
        let hSum = 0, hCnt = 0;
        for (let k = 1; k < candR; k++) {
          const sy = by0 + k * ch;
          let dSum = 0;
          const xsProbe = [bx0 + cw * 0.35, bx0 + cw * 0.65, bx1 - cw * 0.35, bx1 - cw * 0.65];
          for (const xr of xsProbe) {
            let sMin = 255;
            for (let dy = -2; dy <= 2; dy++) {
              const v = luma(getPx(xr, sy + dy));
              if (v < sMin) sMin = v;
            }
            const inAvg = 0.5 * (luma(getPx(xr, sy - ch * 0.25)) + luma(getPx(xr, sy + ch * 0.25)));
            dSum += (inAvg - sMin);
          }
          hSum += dSum / xsProbe.length;
          hCnt++;
        }

        const seamSc = 0.5 * ((vCnt ? vSum / vCnt : 0) + (hCnt ? hSum / hCnt : 0));
        const sc = seamSc - sqErr * 300;
        if (sc > bestSc) {
          bestSc = sc;
          bestSeamScore = seamSc;
          bestRC = [candR, candC];
        }
      }

      if (!bestRC) {
        bestRC = [7, 8];
      }
      R = bestRC[0];
      C = bestRC[1];
    }

    const cw = bw / C;
    const ch = bh / R;
    const rad = Math.min(cw, ch);
    const step = Math.max(2, Math.round(rad * 0.045));
    const inLim = Math.round(rad * 0.20);
    const outLim = Math.round(rad * 0.42);

    // 5. Classify all R x C tiles
    const grid = Array.from({ length: R }, () => new Array(C).fill(' '));
    let playerCount = 0;
    let playerPos = null;

    for (let r = 0; r < R; r++) {
      for (let c = 0; c < C; c++) {
        const cx = bx0 + (c + 0.5) * cw;
        const cy = by0 + (r + 0.5) * ch;

        let ir = 0, ig = 0, ib = 0, inCnt = 0;
        for (let dy = -inLim; dy <= inLim; dy += step) {
          for (let dx = -inLim; dx <= inLim; dx += step) {
            const p = getPx(cx + dx, cy + dy);
            ir += p[0]; ig += p[1]; ib += p[2]; inCnt++;
          }
        }
        ir /= Math.max(1, inCnt); ig /= Math.max(1, inCnt); ib /= Math.max(1, inCnt);

        let or_ = 0, og = 0, ob = 0, outCnt = 0;
        for (let dy = -outLim; dy <= outLim; dy += step) {
          for (let dx = -outLim; dx <= outLim; dx += step) {
            const d = Math.hypot(dx, dy) / rad;
            if (d >= 0.26 && d <= 0.41) {
              const p = getPx(cx + dx, cy + dy);
              or_ += p[0]; og += p[1]; ob += p[2]; outCnt++;
            }
          }
        }
        or_ /= Math.max(1, outCnt); og /= Math.max(1, outCnt); ob /= Math.max(1, outCnt);

        let chTile = ' ';
        // Orange Box ($)
        if (ir > 150 && (ir - ib) > 75 && or_ > 105) {
          chTile = '$';
        }
        // Cyan Player (@)
        else if (ib > 160 && ig > 140 && ir < 115 && (ib - ir) > 90) {
          chTile = '@';
          playerCount++;
          playerPos = { r, c };
        }
        // Green Box on Goal (*)
        else if (ig > 135 && (ig - ir) > 65 && og > 100 && (og - or_) > 42) {
          chTile = '*';
        }
        // Empty Green Goal (.)
        else if (ig > 82 && (ig - ir) > 55 && og < 82) {
          chTile = '.';
        }
        // Brick Wall (#)
        else if ((or_ + og + ob) > 180 && (ir + ig + ib) > 180 && (Math.max(or_, og, ob) - Math.min(or_, og, ob)) < 78) {
          chTile = '#';
        }

        grid[r][c] = chTile;
      }
    }

    // 6. Auto-infer hidden goal under player (+) when boxes == goals + 1!
    let boxCount = 0;
    let goalCount = 0;
    let wallCount = 0;
    for (let r = 0; r < R; r++) {
      for (let c = 0; c < C; c++) {
        const chT = grid[r][c];
        if (chT === '#') wallCount++;
        if (chT === '$' || chT === '*') boxCount++;
        if (chT === '.' || chT === '*' || chT === '+') goalCount++;
      }
    }

    let inferredPlayerOnGoal = false;
    if (boxCount === goalCount + 1 && playerPos && grid[playerPos.r][playerPos.c] === '@') {
      grid[playerPos.r][playerPos.c] = '+';
      goalCount++;
      inferredPlayerOnGoal = true;
    }

    const warnings = [];
    if (playerCount !== 1) {
      warnings.push(`Phát hiện ${playerCount} nhân vật (cần đúng 1). Hãy chỉnh sửa trên bàn cờ.`);
    }
    if (boxCount === 0) {
      warnings.push('Không phát hiện được thùng nào trên bản đồ.');
    } else if (boxCount !== goalCount) {
      warnings.push(`Số thùng (${boxCount}) khác số đích (${goalCount}). Hãy bấm thêm/sửa đích hoặc thùng trên bàn cờ.`);
    }

    // Structural enclosure check: real Sokoban levels enclose player & boxes inside brick walls on all 4 sides
    let enclosedOk = true;
    const isEnclosed = (rr, cc) => {
      if (rr <= 0 || rr >= R - 1 || cc <= 0 || cc >= C - 1) return false;
      let up = false, dn = false, lt = false, rt = false;
      for (let y = rr - 1; y >= 0; y--) if (grid[y][cc] === '#') { up = true; break; }
      for (let y = rr + 1; y < R; y++) if (grid[y][cc] === '#') { dn = true; break; }
      for (let x = cc - 1; x >= 0; x--) if (grid[rr][x] === '#') { lt = true; break; }
      for (let x = cc + 1; x < C; x++) if (grid[rr][x] === '#') { rt = true; break; }
      return up && dn && lt && rt;
    };
    let borderCells = 0, borderWalls = 0;
    for (let r = 0; r < R; r++) {
      for (let c = 0; c < C; c++) {
        const chT = grid[r][c];
        if (r === 0 || r === R - 1 || c === 0 || c === C - 1) {
          borderCells++;
          if (chT === '#') borderWalls++;
        }
        if (chT === '@' || chT === '+' || chT === '$' || chT === '*' || chT === '.') {
          if (!isEnclosed(r, c)) enclosedOk = false;
        }
      }
    }
    const borderWallRatio = borderCells ? borderWalls / borderCells : 0;

    return {
      ok: true,
      rows: R,
      cols: C,
      box: { x0: bx0, y0: by0, x1: bx1, y1: by1, bw, bh, cw, ch },
      grid,
      boxCount,
      goalCount,
      wallCount,
      playerCount,
      playerPos,
      inferredPlayerOnGoal,
      seamScore: bestSeamScore,
      borderWallRatio,
      enclosedOk,
      warnings
    };
  }

  return {
    analyzeSokobanImage
  };
});
