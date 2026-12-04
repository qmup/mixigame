/**
 * line98_solver.js - Grandmaster-level 2-Ply AI Move Recommender for Line 98 (Color Lines)
 * Features:
 *  - Exact 4-directional BFS reachability & shortest animated movement path
 *  - Exact Turn-1 simulation (immediate clears, small-ball growth, auto-clears, small-ball displacement)
 *  - 140 unblocked 5-cell window evaluator with contiguity & reachability awareness
 *  - Anti-fragmentation empty-space connectivity & mobility scoring
 *  - 2-ply lookahead over top candidates to spot guaranteed next-turn clears & tactical blocks
 * Works in Browser and Node.js. Zero external dependencies.
 */

(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.Line98Solver = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DIRS = [
    [0, 1],
    [1, 0],
    [1, 1],
    [1, -1]
  ];

  // Precompute all 5-cell windows for an N x N board (140 windows for N=9)
  const windowCache = new Map();
  function getWindows(N) {
    if (windowCache.has(N)) return windowCache.get(N);
    const wins = [];
    for (let r = 0; r < N; r++) {
      for (let c = 0; c < N; c++) {
        for (const [dr, dc] of DIRS) {
          const er = r + 4 * dr;
          const ec = c + 4 * dc;
          if (er >= 0 && er < N && ec >= 0 && ec < N) {
            const cells = [];
            for (let k = 0; k < 5; k++) {
              cells.push((r + k * dr) * N + (c + k * dc));
            }
            // Edge-friendliness weight (prefer building lines near outer bands, keeping center open)
            const edgeBonus = cells.reduce((s, idx) => {
              const rr = (idx / N) | 0, cc = idx % N;
              const dEdge = Math.min(rr, N - 1 - rr, cc, N - 1 - cc);
              return s + (dEdge === 0 ? 1.0 : dEdge === 1 ? 0.5 : 0.0);
            }, 0) / 5.0;
            wins.push({ cells, dr, dc, edgeBonus });
          }
        }
      }
    }
    windowCache.set(N, wins);
    return wins;
  }

  // Find all cells in lines of >= 5 passing through `originIdx` of color `col`
  function findClearsFromCell(flat, N, originIdx, col) {
    if (!col) return [];
    const r0 = (originIdx / N) | 0;
    const c0 = originIdx % N;
    const toClear = new Set();

    for (const [dr, dc] of DIRS) {
      const line = [originIdx];
      for (const sign of [-1, 1]) {
        let r = r0 + sign * dr;
        let c = c0 + sign * dc;
        while (r >= 0 && r < N && c >= 0 && c < N && flat[r * N + c] === col) {
          line.push(r * N + c);
          r += sign * dr;
          c += sign * dc;
        }
      }
      if (line.length >= 5) {
        for (const idx of line) toClear.add(idx);
      }
    }
    return Array.from(toClear);
  }

  // BFS shortest path from srcIdx to dstIdx on flat grid (only walking through null cells)
  function findShortestPath(flat, N, srcIdx, dstIdx) {
    const prev = new Int16Array(N * N).fill(-1);
    const q = new Int16Array(N * N);
    let head = 0, tail = 0;
    q[tail++] = srcIdx;
    prev[srcIdx] = srcIdx;

    while (head < tail) {
      const cur = q[head++];
      if (cur === dstIdx) break;
      const r = (cur / N) | 0;
      const c = cur % N;
      if (r > 0) {
        const ni = cur - N;
        if (prev[ni] === -1 && flat[ni] === null) { prev[ni] = cur; q[tail++] = ni; }
      }
      if (r + 1 < N) {
        const ni = cur + N;
        if (prev[ni] === -1 && flat[ni] === null) { prev[ni] = cur; q[tail++] = ni; }
      }
      if (c > 0) {
        const ni = cur - 1;
        if (prev[ni] === -1 && flat[ni] === null) { prev[ni] = cur; q[tail++] = ni; }
      }
      if (c + 1 < N) {
        const ni = cur + 1;
        if (prev[ni] === -1 && flat[ni] === null) { prev[ni] = cur; q[tail++] = ni; }
      }
    }

    if (prev[dstIdx] === -1) return null;
    const path = [];
    let cur = dstIdx;
    while (cur !== srcIdx) {
      path.push([(cur / N) | 0, cur % N]);
      cur = prev[cur];
    }
    path.push([(srcIdx / N) | 0, srcIdx % N]);
    path.reverse();
    return path;
  }

  // Compute connected components of empty cells (used for fast reachability & fragmentation check!)
  function computeEmptyComponents(flat, N) {
    const comp = new Int16Array(N * N).fill(-1);
    const compSizes = [];
    const q = new Int16Array(N * N);
    let cid = 0;
    let emptyTotal = 0;

    for (let i = 0; i < N * N; i++) {
      if (flat[i] !== null || comp[i] !== -1) continue;
      let head = 0, tail = 0;
      q[tail++] = i;
      comp[i] = cid;
      while (head < tail) {
        const cur = q[head++];
        const r = (cur / N) | 0, c = cur % N;
        if (r > 0 && flat[cur - N] === null && comp[cur - N] === -1) { comp[cur - N] = cid; q[tail++] = cur - N; }
        if (r + 1 < N && flat[cur + N] === null && comp[cur + N] === -1) { comp[cur + N] = cid; q[tail++] = cur + N; }
        if (c > 0 && flat[cur - 1] === null && comp[cur - 1] === -1) { comp[cur - 1] = cid; q[tail++] = cur - 1; }
        if (c + 1 < N && flat[cur + 1] === null && comp[cur + 1] === -1) { comp[cur + 1] = cid; q[tail++] = cur + 1; }
      }
      compSizes.push(tail);
      emptyTotal += tail;
      cid++;
    }
    return { comp, compSizes, emptyTotal };
  }

  // Fast list of empty component IDs adjacent to cell `idx`
  function adjEmptyComps(comp, N, idx) {
    const r = (idx / N) | 0, c = idx % N;
    const res = [];
    if (r > 0 && comp[idx - N] !== -1) res.push(comp[idx - N]);
    if (r + 1 < N && comp[idx + N] !== -1) res.push(comp[idx + N]);
    if (c > 0 && comp[idx - 1] !== -1) res.push(comp[idx - 1]);
    if (c + 1 < N && comp[idx + 1] !== -1) res.push(comp[idx + 1]);
    return res;
  }

  // Evaluate static positional strength of a board (after move & any small-ball growth)
  function evaluateBoard(flat, N) {
    const wins = getWindows(N);
    const { comp, compSizes, emptyTotal } = computeEmptyComponents(flat, N);

    // Count total balls per color + which empty components each color can reach
    const colorCount = Object.create(null);
    const colorComps = Object.create(null);
    let mobileBalls = 0;
    let totalBalls = 0;

    for (let i = 0; i < N * N; i++) {
      const col = flat[i];
      if (!col) continue;
      totalBalls++;
      colorCount[col] = (colorCount[col] || 0) + 1;
      const ac = adjEmptyComps(comp, N, i);
      if (ac.length > 0) {
        mobileBalls++;
        if (!colorComps[col]) colorComps[col] = new Set();
        for (let k = 0; k < ac.length; k++) colorComps[col].add(ac[k]);
      }
    }

    if (emptyTotal === 0) {
      return { score: -100000, fourThreats: 0, threeThreats: 0, guaranteedNextClear: false, bestColorLine: null };
    }

    let score = 0;
    let fourThreats = 0;
    let threeThreats = 0;
    let guaranteedNextClear = false;
    let bestLineInfo = null; // { color, count, cells, dir }

    // Track best window per (color, line-direction, line-id) to prevent double-counting same 4-line excessively
    // while still rewarding double-open-ended lines modestly!
    const seenFourCells = new Set();

    for (let wi = 0; wi < wins.length; wi++) {
      const win = wins[wi];
      const cells = win.cells;
      let col = null;
      let blocked = false;
      let cnt = 0;
      let adj = 0;
      let lastWasCol = false;
      let emptyIdx = -1;

      for (let k = 0; k < 5; k++) {
        const idx = cells[k];
        const v = flat[idx];
        if (v !== null) {
          if (col === null) col = v;
          else if (v !== col) { blocked = true; break; }
          cnt++;
          if (lastWasCol) adj++;
          lastWasCol = true;
        } else {
          emptyIdx = idx;
          lastWasCol = false;
        }
      }

      if (blocked || col === null) continue;

      if (!bestLineInfo || cnt > bestLineInfo.count || (cnt === bestLineInfo.count && adj > bestLineInfo.adj)) {
        bestLineInfo = { color: col, count: cnt, adj, cells };
      }

      if (cnt === 4) {
        fourThreats++;
        // Check if another ball of `col` OUTSIDE this window can reach `emptyIdx` right now!
        const targetComp = comp[emptyIdx];
        let canCompleteNow = false;
        if (targetComp !== -1 && colorCount[col] >= 5) {
          // Verify at least one ball of `col` outside `cells` touches `targetComp`
          for (let i = 0; i < N * N; i++) {
            if (flat[i] !== col) continue;
            if (cells.includes(i)) continue;
            const ac = adjEmptyComps(comp, N, i);
            if (ac.includes(targetComp)) {
              canCompleteNow = true;
              break;
            }
          }
        }
        const isFresh = !seenFourCells.has(emptyIdx);
        seenFourCells.add(emptyIdx);
        if (canCompleteNow) {
          guaranteedNextClear = true;
          score += isFresh ? 460 : 90;
        } else {
          score += (isFresh ? 195 : 45) + adj * 10 + win.edgeBonus * 8;
        }
      } else if (cnt === 3) {
        threeThreats++;
        const extraSame = Math.max(0, (colorCount[col] || 0) - 3);
        const reachBonus = extraSame >= 2 ? 26 : (extraSame === 1 ? 11 : 0);
        score += 46 + adj * 14 + reachBonus + win.edgeBonus * 6;
      } else if (cnt === 2) {
        score += 9.5 + adj * 4.5 + win.edgeBonus * 2.5;
      } else if (cnt === 1) {
        score += 1.0 + win.edgeBonus * 0.4;
      }
    }

    // Open space & anti-fragmentation
    const maxComp = compSizes.length ? Math.max(...compSizes) : 0;
    const openRatio = maxComp / emptyTotal;
    const crowdFactor = totalBalls > 30 ? 2.2 : (totalBalls > 16 ? 1.4 : 0.8);

    score += emptyTotal * 8.5;
    score -= (1 - openRatio) * 55 * crowdFactor;
    if (compSizes.length > 1) {
      score -= (compSizes.length - 1) * 14 * crowdFactor;
    }
    score += mobileBalls * 2.8 * crowdFactor;

    return { score, fourThreats, threeThreats, guaranteedNextClear, bestLineInfo, emptyTotal };
  }

  // Generate all legal moves (srcIdx, dstIdx) using connected empty components (ultra-fast!)
  function generateLegalMoves(flat, N) {
    const { comp } = computeEmptyComponents(flat, N);
    const compCells = new Map();
    for (let i = 0; i < N * N; i++) {
      if (flat[i] === null) {
        const c = comp[i];
        if (!compCells.has(c)) compCells.set(c, []);
        compCells.get(c).push(i);
      }
    }

    const moves = [];
    for (let src = 0; src < N * N; src++) {
      if (flat[src] === null) continue;
      const adj = adjEmptyComps(comp, N, src);
      if (!adj.length) continue;
      const seenComps = new Set(adj);
      for (const cid of seenComps) {
        const targets = compCells.get(cid);
        for (let k = 0; k < targets.length; k++) {
          moves.push([src, targets[k]]);
        }
      }
    }
    return moves;
  }

  // Simulate moving src -> dst on (flatBig, flatSmall)
  function simulateTurn(flatBig, flatSmall, N, src, dst) {
    const next = flatBig.slice();
    const col = next[src];
    next[src] = null;
    next[dst] = col;

    // 1. Check immediate line clear from moved ball
    const cleared = findClearsFromCell(next, N, dst, col);
    if (cleared.length >= 5) {
      for (const idx of cleared) next[idx] = null;
      return {
        nextBig: next,
        clearedNow: cleared.length,
        clearedCells: cleared,
        autoCleared: 0,
        displacedSmall: null,
        grewSmall: false
      };
    }

    // 2. Otherwise, small preview balls grow into big balls!
    let displacedSmall = null;
    const grownIndices = [];
    if (flatSmall) {
      for (let i = 0; i < N * N; i++) {
        const sc = flatSmall[i];
        if (!sc) continue;
        if (i === dst) {
          displacedSmall = sc; // kicked out to a random remaining empty cell
        } else if (next[i] === null) {
          next[i] = sc;
          grownIndices.push(i);
        }
      }
    }

    // 3. Check if any newly grown small ball auto-clears a line of >= 5!
    const autoSet = new Set();
    for (const gi of grownIndices) {
      const c2 = findClearsFromCell(next, N, gi, next[gi]);
      for (const idx of c2) autoSet.add(idx);
    }
    const autoCleared = Array.from(autoSet);
    for (const idx of autoCleared) next[idx] = null;

    return {
      nextBig: next,
      clearedNow: 0,
      clearedCells: [],
      autoCleared: autoCleared.length,
      autoClearedCells: autoCleared,
      displacedSmall,
      grewSmall: grownIndices.length > 0
    };
  }

  function scoreTurn1(flatBig, flatSmall, N, src, dst) {
    const col = flatBig[src];
    const sim = simulateTurn(flatBig, flatSmall, N, src, dst);
    const ev = evaluateBoard(sim.nextBig, N);

    let total = ev.score;
    if (sim.clearedNow >= 5) {
      // Immediate clear: HUGE reward + free turn (no small balls grew!)
      total += 1600 + (sim.clearedNow - 5) * 450;
    } else if (sim.autoCleared >= 5) {
      // Growing small ball completed a 5-line!
      total += 1250 + (sim.autoCleared - 5) * 400;
    }

    if (sim.displacedSmall) {
      // Displaced small ball still spawns on a random empty cell, so offset the phantom +8.5 emptyTotal credit
      total -= 8.5;
      if (sim.displacedSmall === col) {
        // Stepping on a small ball of the SAME color wastes a free adjacent build!
        total -= 95;
      } else {
        // Stepping on a DIFFERENT color small ball kicks it out randomly (slight risk when board crowded)
        total -= ev.emptyTotal < 24 ? 12 : 4;
      }
    }

    return { src, dst, col, sim, ev, score1: total };
  }

  function describeMove(cand, N, colorNames) {
    const sr = (cand.src / N) | 0, sc = cand.src % N;
    const dr = (cand.dst / N) | 0, dc = cand.dst % N;
    const cname = (colorNames && colorNames[cand.col]) ? colorNames[cand.col].name : cand.col;

    if (cand.sim.clearedNow >= 5) {
      return `Ăn ngay ${cand.sim.clearedNow} bóng ${cname} và giữ lượt (bóng nhỏ không mọc)!`;
    }
    if (cand.sim.autoCleared >= 5) {
      return `Kích hoạt bóng nhỏ mọc lên ăn ngay ${cand.sim.autoCleared} bóng!`;
    }
    const parts = [];
    if (cand.sim.displacedSmall && cand.sim.displacedSmall !== cand.col) {
      const dname = (colorNames && colorNames[cand.sim.displacedSmall]) ? colorNames[cand.sim.displacedSmall].name : cand.sim.displacedSmall;
      parts.push(`Đẩy bóng nhỏ ${dname} ra khỏi ô (${dr + 1},${dc + 1})`);
    }
    if (cand.ev.guaranteedNextClear || cand.ply2Clears >= 5) {
      parts.push(`tạo thế 4/5 chắc chắn ăn ở lượt kế tiếp!`);
    } else if (cand.ev.bestLineInfo && cand.ev.bestLineInfo.count >= 4) {
      const bname = (colorNames && colorNames[cand.ev.bestLineInfo.color]) ? colorNames[cand.ev.bestLineInfo.color].name : cand.ev.bestLineInfo.color;
      parts.push(`lập chuỗi 4/5 bóng ${bname} thông thoáng (chỉ thiếu 1 bóng để ăn)`);
    } else if (cand.ev.bestLineInfo && cand.ev.bestLineInfo.count === 3) {
      const bname = (colorNames && colorNames[cand.ev.bestLineInfo.color]) ? colorNames[cand.ev.bestLineInfo.color].name : cand.ev.bestLineInfo.color;
      parts.push(`gom thành bộ 3 bóng ${bname} có đủ 5 ô trống để mở đường ăn`);
    } else {
      parts.push(`gom bóng ${cname} từ (${sr + 1},${sc + 1}) → (${dr + 1},${dc + 1}) tối ưu không gian`);
    }
    const s = parts.join(' để ');
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  function findBestMoves(bigGrid, smallGrid, options = {}) {
    const t0 = Date.now();
    const N = bigGrid.length;
    const topK = options.topK || 5;
    const colorMeta = options.colors || null;

    const flatBig = new Array(N * N);
    const flatSmall = new Array(N * N);
    for (let r = 0; r < N; r++) {
      for (let c = 0; c < N; c++) {
        flatBig[r * N + c] = bigGrid[r][c] || null;
        flatSmall[r * N + c] = (smallGrid && smallGrid[r] && smallGrid[r][c]) || null;
      }
    }

    const legal = generateLegalMoves(flatBig, N);
    if (!legal.length) {
      return {
        ok: false,
        gameOver: true,
        error: 'Không còn nước đi hợp lệ nào trên bàn cờ (bị kẹt hoặc đầy bàn).',
        moves: [],
        elapsedMs: Date.now() - t0
      };
    }

    // Ply 1: Evaluate ALL legal moves
    const scored = new Array(legal.length);
    for (let i = 0; i < legal.length; i++) {
      scored[i] = scoreTurn1(flatBig, flatSmall, N, legal[i][0], legal[i][1]);
    }
    scored.sort((a, b) => b.score1 - a.score1);

    // Ply 2 Lookahead: refine top 24 candidates (plus top small-ball displacement moves)
    const shortlistSet = new Set();
    const shortlist = [];
    for (let i = 0; i < Math.min(24, scored.length); i++) {
      shortlist.push(scored[i]);
      shortlistSet.add(i);
    }
    for (let i = 24; i < scored.length && shortlist.length < 32; i++) {
      if (scored[i].sim.displacedSmall && scored[i].sim.displacedSmall !== scored[i].col) {
        shortlist.push(scored[i]);
        shortlistSet.add(i);
      }
    }

    for (const cand of shortlist) {
      cand.ply2Clears = 0;
      if (cand.sim.clearedNow >= 5) {
        // Immediate clear + free turn (no small balls grow!): strictly top priority!
        cand.finalScore = cand.score1 + 750;
        continue;
      }
      if (cand.sim.autoCleared >= 5) {
        // Immediate auto-clear via growing small ball: guaranteed points & board space now!
        cand.finalScore = cand.score1 + 450;
        continue;
      }
      // Look 1 more move ahead on `cand.sim.nextBig` (knowing exact grown small balls!)
      const nextLegal = generateLegalMoves(cand.sim.nextBig, N);
      if (!nextLegal.length) {
        cand.finalScore = cand.score1 - 50000; // Avoid self-trapping into Game Over!
        continue;
      }
      let bestPly2 = -1e9;
      let bestPly2Clears = 0;
      // Fast sample/scan all ply-2 moves (skip small-ball growth since unknown on turn 2)
      for (let j = 0; j < nextLegal.length; j++) {
        const [s2, d2] = nextLegal[j];
        const col2 = cand.sim.nextBig[s2];
        const tmp = cand.sim.nextBig.slice();
        tmp[s2] = null;
        tmp[d2] = col2;
        const cl2 = findClearsFromCell(tmp, N, d2, col2);
        let sc2;
        if (cl2.length >= 5) {
          for (const idx of cl2) tmp[idx] = null;
          sc2 = 1500 + (cl2.length - 5) * 400 + evaluateBoard(tmp, N).score;
          if (cl2.length > bestPly2Clears) bestPly2Clears = cl2.length;
        } else {
          sc2 = evaluateBoard(tmp, N).score;
        }
        if (sc2 > bestPly2) bestPly2 = sc2;
      }
      cand.ply2Clears = bestPly2Clears;
      cand.finalScore = cand.score1 * 0.65 + bestPly2 * 0.35;
    }

    shortlist.sort((a, b) => b.finalScore - a.finalScore);

    // Format top-K distinct moves with exact shortest BFS animation path
    const topMoves = shortlist.slice(0, topK).map((cand, rank) => {
      const path = findShortestPath(flatBig, N, cand.src, cand.dst) || [];
      const nextBig2D = Array.from({ length: N }, (_, r) =>
        cand.sim.nextBig.slice(r * N, (r + 1) * N)
      );
      return {
        rank: rank + 1,
        fromR: (cand.src / N) | 0,
        fromC: cand.src % N,
        toR: (cand.dst / N) | 0,
        toC: cand.dst % N,
        color: cand.col,
        score: Math.round(cand.finalScore),
        clearedNow: cand.sim.clearedNow,
        autoCleared: cand.sim.autoCleared,
        displacedSmall: cand.sim.displacedSmall,
        path,
        pathSteps: Math.max(0, path.length - 1),
        nextBigGrid: nextBig2D,
        reason: describeMove(cand, N, colorMeta)
      };
    });

    return {
      ok: true,
      legalCount: legal.length,
      bestMove: topMoves[0],
      moves: topMoves,
      elapsedMs: Date.now() - t0
    };
  }

  return {
    findBestMoves,
    findShortestPath,
    findClearsFromCell
  };
});
