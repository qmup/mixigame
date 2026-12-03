/**
 * jigsaw_solver.js - High-Precision Jigsaw Shift Puzzle Solver
 * Combines:
 *  1. Bidirectional gradient-extrapolated CIELAB seam dissimilarity (shoulders + tab crown)
 *  2. Second-best ratio normalization & Best-Buddy confidence scoring
 *  3. Exact Held-Karp DP for all 4 interlocking borders
 *  4. MRV-guided backtracking interior assembly
 *  5. Exact Branch-and-Bound Large Neighborhood Search (2x2..4x4 windows + worst-seam holes + signature swaps)
 *  6. Shortest assembly step planner (N-1 connected snaps, plus exact minimum cycle-decomposition swaps for in-place grids)
 *
 * Works in Browser and Node.js. Zero external dependencies.
 */

(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.JigsawSolver = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const INF = 1e9;

  function seamDissim(pa, pb) {
    const n = pa.length;
    let tot = 0, wsum = 0;
    for (let k = 0; k < n; k++) {
      const a1 = pa[k][0], a2 = pa[k][1], wt = pa[k][2];
      const b1 = pb[k][0], b2 = pb[k][1];

      const dL = a1[0] - b1[0];
      const da = a1[1] - b1[1];
      const db = a1[2] - b1[2];
      const d1 = Math.sqrt(dL * dL + da * da + db * db);

      const pL = (a1[0] + 0.5 * (a1[0] - a2[0])) - (b1[0] + 0.5 * (b1[0] - b2[0]));
      const pa_ = (a1[1] + 0.5 * (a1[1] - a2[1])) - (b1[1] + 0.5 * (b1[1] - b2[1]));
      const pb_ = (a1[2] + 0.5 * (a1[2] - a2[2])) - (b1[2] + 0.5 * (b1[2] - b2[2]));
      const d2 = Math.sqrt(pL * pL + pa_ * pa_ + pb_ * pb_);

      tot += wt * Math.pow(0.55 * d1 + 0.45 * d2, 0.75);
      wsum += wt;
    }
    return wsum > 0 ? tot / wsum : INF;
  }

  function buildCostMatrices(pieces, profiles, enforceShapes) {
    const N = pieces.length;
    const Hraw = Array.from({ length: N }, () => new Float64Array(N).fill(INF));
    const Vraw = Array.from({ length: N }, () => new Float64Array(N).fill(INF));

    for (let i = 0; i < N; i++) {
      const ei = pieces[i].e;
      const pi = profiles[i];
      for (let j = 0; j < N; j++) {
        if (i === j) continue;
        const ej = pieces[j].e;
        const pj = profiles[j];
        if (pi.R && pj.L && (!enforceShapes || (ei.R !== 0 && ei.R + ej.L === 0))) {
          Hraw[i][j] = seamDissim(pi.R, pj.L);
        }
        if (pi.B && pj.T && (!enforceShapes || (ei.B !== 0 && ei.B + ej.T === 0))) {
          Vraw[i][j] = seamDissim(pi.B, pj.T);
        }
      }
    }

    function normalize(raw) {
      const rowBest = new Int32Array(N).fill(-1);
      const rowSecond = new Float64Array(N).fill(INF);
      const colBest = new Int32Array(N).fill(-1);
      const colSecond = new Float64Array(N).fill(INF);

      for (let i = 0; i < N; i++) {
        let b1 = INF, b2 = INF, bi = -1;
        for (let j = 0; j < N; j++) {
          const d = raw[i][j];
          if (d >= INF) continue;
          if (d < b1) { b2 = b1; b1 = d; bi = j; }
          else if (d < b2) { b2 = d; }
        }
        rowBest[i] = bi;
        rowSecond[i] = b2 < INF ? b2 : (b1 < INF ? b1 + 1.0 : INF);
      }
      for (let j = 0; j < N; j++) {
        let b1 = INF, b2 = INF, bi = -1;
        for (let i = 0; i < N; i++) {
          const d = raw[i][j];
          if (d >= INF) continue;
          if (d < b1) { b2 = b1; b1 = d; bi = i; }
          else if (d < b2) { b2 = d; }
        }
        colBest[j] = bi;
        colSecond[j] = b2 < INF ? b2 : (b1 < INF ? b1 + 1.0 : INF);
      }

      const norm = Array.from({ length: N }, () => new Float64Array(N).fill(INF));
      const bb = new Set();
      for (let i = 0; i < N; i++) {
        for (let j = 0; j < N; j++) {
          const d = raw[i][j];
          if (d >= INF) continue;
          const ratio = 0.5 * (d / (rowSecond[i] + 0.15) + d / (colSecond[j] + 0.15));
          const isBB = (rowBest[i] === j && colBest[j] === i);
          if (isBB) bb.add(i * N + j);
          norm[i][j] = ratio * 3.5 + d * 0.55 - (isBB ? 0.75 : 0.0);
        }
      }
      return { norm, bb };
    }

    const { norm: Hcost, bb: Hbb } = normalize(Hraw);
    const { norm: Vcost, bb: Vbb } = normalize(Vraw);
    return { Hraw, Vraw, Hcost, Vcost, Hbb, Vbb };
  }

  // Exact Held-Karp bitmask DP for solving a border chain: start -> perm(mids) -> end
  function solveChainExact(start, mids, end, costMat) {
    const m = mids.length;
    if (m === 0) {
      return costMat[start][end] < INF ? [start, end] : null;
    }
    const full = (1 << m) - 1;
    // dp[mask * m + last] = min cost to start at `start`, visit `mask`, end at `mids[last]`
    const dp = new Float64Array((1 << m) * m).fill(INF);
    const parent = new Int32Array((1 << m) * m).fill(-1);

    for (let i = 0; i < m; i++) {
      const c = costMat[start][mids[i]];
      if (c < INF) dp[(1 << i) * m + i] = c;
    }

    for (let mask = 1; mask <= full; mask++) {
      for (let last = 0; last < m; last++) {
        if (!(mask & (1 << last))) continue;
        const cur = dp[mask * m + last];
        if (cur >= INF) continue;
        const u = mids[last];
        for (let nxt = 0; nxt < m; nxt++) {
          if (mask & (1 << nxt)) continue;
          const w = costMat[u][mids[nxt]];
          if (w >= INF) continue;
          const nmask = mask | (1 << nxt);
          const idx = nmask * m + nxt;
          const cand = cur + w;
          if (cand < dp[idx]) {
            dp[idx] = cand;
            parent[idx] = last;
          }
        }
      }
    }

    let bestCost = INF, bestLast = -1;
    for (let last = 0; last < m; last++) {
      const c = dp[full * m + last];
      if (c >= INF) continue;
      const fin = costMat[mids[last]][end];
      if (fin >= INF) continue;
      if (c + fin < bestCost) {
        bestCost = c + fin;
        bestLast = last;
      }
    }
    if (bestLast === -1) return null;

    const seq = new Array(m);
    let mask = full, cur = bestLast;
    for (let pos = m - 1; pos >= 0; pos--) {
      seq[pos] = mids[cur];
      const prev = parent[mask * m + cur];
      mask ^= (1 << cur);
      cur = prev;
    }
    return [start, ...seq, end];
  }

  // Deterministic PRNG for reproducible multi-start restarts
  function makeRng(seed) {
    let s = seed >>> 0;
    return () => {
      s = (Math.imul(1664525, s) + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }

  function solveJigsawCore(visionData, opts = {}) {
    const t0 = Date.now();
    const { pieces, profiles, R, C, shapeConsistent } = visionData;
    const N = pieces.length;

    if (!shapeConsistent) {
      return {
        solved: false,
        error: `Hình dạng cạnh mảnh ghép không khớp hoàn toàn với lưới ${R}×${C} (${N} mảnh). Hãy kiểm tra ảnh rõ nét hơn hoặc tránh che khuất mảnh.`
      };
    }

    const { Hcost, Vcost, Hbb, Vbb } = buildCostMatrices(pieces, profiles, true);

    const tl = pieces.find((p) => p.e.T === 0 && p.e.L === 0).id;
    const tr = pieces.find((p) => p.e.T === 0 && p.e.R === 0).id;
    const bl = pieces.find((p) => p.e.B === 0 && p.e.L === 0).id;
    const br = pieces.find((p) => p.e.B === 0 && p.e.R === 0).id;

    const topMid = pieces.filter((p) => p.e.T === 0 && p.e.L !== 0 && p.e.R !== 0).map((p) => p.id);
    const botMid = pieces.filter((p) => p.e.B === 0 && p.e.L !== 0 && p.e.R !== 0).map((p) => p.id);
    const leftMid = pieces.filter((p) => p.e.L === 0 && p.e.T !== 0 && p.e.B !== 0).map((p) => p.id);
    const rightMid = pieces.filter((p) => p.e.R === 0 && p.e.T !== 0 && p.e.B !== 0).map((p) => p.id);
    const interior = pieces.filter((p) => p.e.T !== 0 && p.e.B !== 0 && p.e.L !== 0 && p.e.R !== 0).map((p) => p.id);

    const topRow = solveChainExact(tl, topMid, tr, Hcost);
    const botRow = solveChainExact(bl, botMid, br, Hcost);
    const leftCol = solveChainExact(tl, leftMid, bl, Vcost);
    const rightCol = solveChainExact(tr, rightMid, br, Vcost);

    if (!topRow || !botRow || !leftCol || !rightCol) {
      return { solved: false, error: 'Không thể ghép kín 4 viền ngoài với cấu trúc khuyết/lồi nhận diện được.' };
    }

    const initGrid = Array.from({ length: R }, () => new Int32Array(C).fill(-1));
    for (let c = 0; c < C; c++) { initGrid[0][c] = topRow[c]; initGrid[R - 1][c] = botRow[c]; }
    for (let r = 0; r < R; r++) { initGrid[r][0] = leftCol[r]; initGrid[r][C - 1] = rightCol[r]; }

    function fitsCell(grid, r, c, pid) {
      const e = pieces[pid].e;
      if (r === 0 && e.T !== 0) return false;
      if (r === R - 1 && e.B !== 0) return false;
      if (c === 0 && e.L !== 0) return false;
      if (c === C - 1 && e.R !== 0) return false;
      if (r > 0 && grid[r - 1][c] !== -1 && pieces[grid[r - 1][c]].e.B + e.T !== 0) return false;
      if (r + 1 < R && grid[r + 1][c] !== -1 && pieces[grid[r + 1][c]].e.T + e.B !== 0) return false;
      if (c > 0 && grid[r][c - 1] !== -1 && pieces[grid[r][c - 1]].e.R + e.L !== 0) return false;
      if (c + 1 < C && grid[r][c + 1] !== -1 && pieces[grid[r][c + 1]].e.L + e.R !== 0) return false;
      return true;
    }

    function cellCost(grid, r, c, pid) {
      let cost = 0;
      if (r > 0 && grid[r - 1][c] !== -1) cost += Vcost[grid[r - 1][c]][pid];
      if (r + 1 < R && grid[r + 1][c] !== -1) cost += Vcost[pid][grid[r + 1][c]];
      if (c > 0 && grid[r][c - 1] !== -1) cost += Hcost[grid[r][c - 1]][pid];
      if (c + 1 < C && grid[r][c + 1] !== -1) cost += Hcost[pid][grid[r][c + 1]];
      return cost;
    }

    function totalEnergy(grid) {
      let tot = 0;
      for (let r = 0; r < R; r++) {
        for (let c = 0; c < C; c++) {
          const p = grid[r][c];
          if (c + 1 < C) tot += Hcost[p][grid[r][c + 1]];
          if (r + 1 < R) tot += Vcost[p][grid[r + 1][c]];
        }
      }
      return tot;
    }

    function fillInterior(baseGrid, unused, rng) {
      const grid = baseGrid.map((row) => Int32Array.from(row));
      const rem = new Set(unused);
      let nodes = 0;

      function dfs() {
        if (rem.size === 0) return true;
        if (++nodes > 60000) return false;

        let bestR = -1, bestC = -1, bestCands = null;
        let bestPrio = 9, bestNbrs = -1, bestMargin = -1e9, bestLen = 1e9;

        for (let r = 1; r < R - 1; r++) {
          for (let c = 1; c < C - 1; c++) {
            if (grid[r][c] !== -1) continue;
            const cands = [];
            for (const pid of rem) {
              if (fitsCell(grid, r, c, pid)) {
                let sc = cellCost(grid, r, c, pid);
                if (rng) sc += rng() * 0.75;
                cands.push([sc, pid]);
              }
            }
            if (cands.length === 0) return false;
            cands.sort((a, b) => a[0] - b[0]);

            const prio = cands.length === 1 ? 0 : 1;
            const nbrs = (grid[r - 1][c] !== -1 ? 1 : 0) + (grid[r + 1][c] !== -1 ? 1 : 0) +
                         (grid[r][c - 1] !== -1 ? 1 : 0) + (grid[r][c + 1] !== -1 ? 1 : 0);
            const margin = cands.length >= 2 ? (cands[1][0] - cands[0][0]) : 100.0;

            const better =
              prio < bestPrio ||
              (prio === bestPrio && (
                nbrs > bestNbrs ||
                (nbrs === bestNbrs && (
                  margin > bestMargin ||
                  (margin === bestMargin && cands.length < bestLen)
                ))
              ));
            if (better) {
              bestPrio = prio; bestNbrs = nbrs; bestMargin = margin; bestLen = cands.length;
              bestR = r; bestC = c; bestCands = cands;
            }
          }
        }

        for (let k = 0; k < bestCands.length; k++) {
          const pid = bestCands[k][1];
          grid[bestR][bestC] = pid;
          rem.delete(pid);
          if (dfs()) return true;
          rem.add(pid);
          grid[bestR][bestC] = -1;
        }
        return false;
      }

      return dfs() ? grid : null;
    }

    function optimizeWindowExact(grid, coords, maxNodes) {
      const k = coords.length;
      const origPids = coords.map(([r, c]) => grid[r][c]);
      const coordKey = new Set(coords.map(([r, c]) => r * C + c));

      const edgesH = [], edgesV = [];
      for (let i = 0; i < k; i++) {
        const [r, c] = coords[i];
        if (c > 0 && !coordKey.has(r * C + (c - 1))) edgesH.push([r, c - 1, r, c]);
        if (c + 1 < C) edgesH.push([r, c, r, c + 1]);
        if (r > 0 && !coordKey.has((r - 1) * C + c)) edgesV.push([r - 1, c, r, c]);
        if (r + 1 < R) edgesV.push([r, c, r + 1, c]);
      }

      let origCost = 0;
      for (const [r1, c1, r2, c2] of edgesH) origCost += Hcost[grid[r1][c1]][grid[r2][c2]];
      for (const [r1, c1, r2, c2] of edgesV) origCost += Vcost[grid[r1][c1]][grid[r2][c2]];

      // Safe lower bound per unscored edge
      let minE = 0.0;
      for (let i = 0; i < k; i++) {
        const a = origPids[i];
        for (let b = 0; b < N; b++) {
          if (Hcost[a][b] < minE) minE = Hcost[a][b];
          if (Vcost[a][b] < minE) minE = Vcost[a][b];
        }
      }
      const totalEdges = edgesH.length + edgesV.length;

      let bestCost = origCost;
      let bestAssign = origPids.slice();

      for (const [r, c] of coords) grid[r][c] = -1;
      const rem = new Set(origPids);
      let nodes = 0;

      function bt(placed, curCost, scoredEdges) {
        if (curCost + (totalEdges - scoredEdges) * minE >= bestCost - 1e-6) return;
        if (placed === k) {
          bestCost = curCost;
          for (let i = 0; i < k; i++) bestAssign[i] = grid[coords[i][0]][coords[i][1]];
          return;
        }
        if (++nodes > maxNodes) return;

        let bestR = -1, bestC = -1, bestCands = null;
        let bestLen = 1e9, bestNbrs = -1, bestSc = 1e9;

        for (let i = 0; i < k; i++) {
          const [r, c] = coords[i];
          if (grid[r][c] !== -1) continue;
          const cands = [];
          for (const pid of rem) {
            if (fitsCell(grid, r, c, pid)) {
              cands.push([cellCost(grid, r, c, pid), pid]);
            }
          }
          if (cands.length === 0) return;
          cands.sort((a, b) => a[0] - b[0]);
          const nbrs = (r > 0 && grid[r - 1][c] !== -1 ? 1 : 0) +
                       (r + 1 < R && grid[r + 1][c] !== -1 ? 1 : 0) +
                       (c > 0 && grid[r][c - 1] !== -1 ? 1 : 0) +
                       (c + 1 < C && grid[r][c + 1] !== -1 ? 1 : 0);
          if (
            cands.length < bestLen ||
            (cands.length === bestLen && (nbrs > bestNbrs || (nbrs === bestNbrs && cands[0][0] < bestSc)))
          ) {
            bestLen = cands.length; bestNbrs = nbrs; bestSc = cands[0][0];
            bestR = r; bestC = c; bestCands = cands;
          }
        }

        const addedEdges = (bestR > 0 && grid[bestR - 1][bestC] !== -1 ? 1 : 0) +
                           (bestR + 1 < R && grid[bestR + 1][bestC] !== -1 ? 1 : 0) +
                           (bestC > 0 && grid[bestR][bestC - 1] !== -1 ? 1 : 0) +
                           (bestC + 1 < C && grid[bestR][bestC + 1] !== -1 ? 1 : 0);

        for (let i = 0; i < bestCands.length; i++) {
          const [inc, pid] = bestCands[i];
          grid[bestR][bestC] = pid;
          rem.delete(pid);
          bt(placed + 1, curCost + inc, scoredEdges + addedEdges);
          rem.add(pid);
          grid[bestR][bestC] = -1;
        }
      }

      bt(0, 0, 0);
      let changed = false;
      for (let i = 0; i < k; i++) {
        grid[coords[i][0]][coords[i][1]] = bestAssign[i];
        if (bestAssign[i] !== origPids[i]) changed = true;
      }
      return changed;
    }

    function refineGrid(grid) {
      for (let pass = 0; pass < 20; pass++) {
        let changed = false;

        // 1. All identical-signature 2-swaps & small signature groups
        const bySig = new Map();
        for (let r = 0; r < R; r++) {
          for (let c = 0; c < C; c++) {
            const e = pieces[grid[r][c]].e;
            const sig = `${e.T},${e.R},${e.B},${e.L}`;
            if (!bySig.has(sig)) bySig.set(sig, []);
            bySig.get(sig).push([r, c]);
          }
        }
        for (const cells of bySig.values()) {
          if (cells.length < 2) continue;
          for (let i = 0; i < cells.length; i++) {
            for (let j = i + 1; j < cells.length; j++) {
              if (optimizeWindowExact(grid, [cells[i], cells[j]], 200)) changed = true;
            }
          }
          if (cells.length >= 3 && cells.length <= 8) {
            if (optimizeWindowExact(grid, cells, 3500)) changed = true;
          }
        }

        // 2. Sliding exact windows: 2x2, 2x3, 3x2, 3x3, 3x4, 4x3, 4x4
        const shapes = [
          [2, 2, 1500], [2, 3, 3500], [3, 2, 3500],
          [3, 3, 7000], [3, 4, 14000], [4, 3, 14000], [4, 4, 22000]
        ];
        for (const [wh, ww, lim] of shapes) {
          if (wh > R || ww > C) continue;
          for (let r0 = 0; r0 <= R - wh; r0++) {
            for (let c0 = 0; c0 <= C - ww; c0++) {
              const coords = [];
              for (let dr = 0; dr < wh; dr++) {
                for (let dc = 0; dc < ww; dc++) coords.push([r0 + dr, c0 + dc]);
              }
              if (optimizeWindowExact(grid, coords, lim)) changed = true;
            }
          }
        }

        // 3. Targeted worst-seam interior LNS (jointly re-solves up to 12 worst interior cells!)
        if (R > 2 && C > 2) {
          const scored = [];
          for (let r = 1; r < R - 1; r++) {
            for (let c = 1; c < C - 1; c++) {
              scored.push([cellCost(grid, r, c, grid[r][c]), [r, c]]);
            }
          }
          scored.sort((a, b) => b[0] - a[0]);
          for (const kWorst of [6, 9, 12]) {
            if (scored.length >= kWorst) {
              const coords = scored.slice(0, kWorst).map((x) => x[1]);
              if (optimizeWindowExact(grid, coords, 20000)) changed = true;
            }
          }
        }

        if (!changed) break;
      }
      return grid;
    }

    const numTrials = opts.trials || 4;
    let bestGrid = null;
    let bestE = INF;

    for (let t = 0; t < numTrials; t++) {
      const rng = t === 0 ? null : makeRng(400 + t * 97);
      const g = interior.length > 0 ? fillInterior(initGrid, interior, rng) : initGrid.map((r) => Int32Array.from(r));
      if (!g) continue;
      refineGrid(g);
      const E = totalEnergy(g);
      if (E < bestE) {
        bestE = E;
        bestGrid = g.map((row) => Array.from(row));
      }
    }

    if (!bestGrid) {
      return { solved: false, error: 'Không tìm được cách lắp hợp lệ cho phần lõi bên trong.' };
    }

    // Count Best-Buddy matches as a confidence score
    const totalSeams = R * (C - 1) + (R - 1) * C;
    let bbMatched = 0;
    for (let r = 0; r < R; r++) {
      for (let c = 0; c < C; c++) {
        const p = bestGrid[r][c];
        if (c + 1 < C && Hbb.has(p * N + bestGrid[r][c + 1])) bbMatched++;
        if (r + 1 < R && Vbb.has(p * N + bestGrid[r + 1][c])) bbMatched++;
      }
    }

    // Build piece -> target (r, c) lookup
    const targetOf = new Array(N);
    for (let r = 0; r < R; r++) {
      for (let c = 0; c < C; c++) {
        targetOf[bestGrid[r][c]] = { r, c };
      }
    }

    // Shortest connected assembly steps (N-1 snaps from anchor (0,0), row-by-row so every snap attaches to an existing piece!)
    const assemblySteps = [];
    for (let r = 0; r < R; r++) {
      for (let c = 0; c < C; c++) {
        const pid = bestGrid[r][c];
        const piece = pieces[pid];
        let snapTo = null;
        if (c > 0) snapTo = { r, c: c - 1, dir: 'bên phải' };
        else if (r > 0) snapTo = { r: r - 1, c, dir: 'bên dưới' };
        assemblySteps.push({
          step: assemblySteps.length + 1,
          pieceId: pid,
          trayR: piece.trayR,
          trayC: piece.trayC,
          targetR: r,
          targetC: c,
          snapTo
        });
      }
    }

    // Exact minimum pair-swaps via permutation cycle decomposition (used when board is already an in-place R x C grid!)
    let minSwaps = null;
    if (visionData.isInPlaceGrid) {
      // Piece currently at cell idx = trayR*C + trayC belongs at dest = targetR*C + targetC
      const curAt = new Int32Array(N);
      for (let pid = 0; pid < N; pid++) {
        const pos = pieces[pid].trayR * C + pieces[pid].trayC;
        curAt[pos] = pid;
      }
      const posOf = new Int32Array(N);
      for (let pos = 0; pos < N; pos++) posOf[curAt[pos]] = pos;

      const swaps = [];
      for (let r = 0; r < R; r++) {
        for (let c = 0; c < C; c++) {
          const wantPos = r * C + c;
          const wantPid = bestGrid[r][c];
          if (curAt[wantPos] === wantPid) continue;
          const curPos = posOf[wantPid];
          const otherPid = curAt[wantPos];
          swaps.push({
            step: swaps.length + 1,
            fromR: Math.floor(curPos / C),
            fromC: curPos % C,
            toR: r,
            toC: c,
            pieceA: wantPid,
            pieceB: otherPid
          });
          curAt[wantPos] = wantPid;
          curAt[curPos] = otherPid;
          posOf[wantPid] = wantPos;
          posOf[otherPid] = curPos;
        }
      }
      minSwaps = swaps;
    }

    return {
      solved: true,
      R,
      C,
      grid: bestGrid,
      targetOf,
      assemblySteps,
      minSwaps,
      energy: Math.round(bestE * 100) / 100,
      bestBuddies: bbMatched,
      totalSeams,
      elapsedMs: Date.now() - t0
    };
  }

  // Async wrapper that yields once so the browser can paint progress state before solving
  function solveAsync(visionData, opts = {}, onProgress = null) {
    return new Promise((resolve) => {
      if (onProgress) onProgress('Đang so khớp cạnh màu CIELAB & tối ưu toàn cục...');
      setTimeout(() => {
        const res = solveJigsawCore(visionData, opts);
        resolve(res);
      }, 20);
    });
  }

  return {
    solve: solveJigsawCore,
    solveAsync
  };
});
