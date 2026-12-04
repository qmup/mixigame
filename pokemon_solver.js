/**
 * pokemon_solver.js - Optimal Pokemon / Pikachu / Onet Connect (<= 2 turns) Path Finder
 * & Full-Board Deadlock-Free Solver.
 *
 * Features:
 * - Exact shortest 0/1/2-turn orthogonal path finder (including 1-cell outer border routing)
 * - Supports Static (no shift) + Gravity Shift modes (Down, Up, Left, Right)
 * - Fast full-board backtracking DFS with Dominant-Pair Pruning (static mode) & Zobrist visited pruning
 * - Generates simultaneous multi-pair clickable batches (1, 2, 3...) for ultra-fast Live Capture play
 *
 * Works in Browser and Node.js. Zero external dependencies.
 */

(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.PokemonSolver = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function cloneGrid(grid) {
    return grid.map((row) => row.slice());
  }

  function isEmpty(grid, R, C, r, c) {
    if (r < 0 || r >= R || c < 0 || c >= C) return true; // Outer 1-cell border is always open
    return grid[r][c] === 0;
  }

  function clearH(grid, R, C, r, cA, cB) {
    if (r < 0 || r >= R) return true;
    const lo = Math.min(cA, cB) + 1;
    const hi = Math.max(cA, cB) - 1;
    for (let c = lo; c <= hi; c++) {
      if (c >= 0 && c < C && grid[r][c] !== 0) return false;
    }
    return true;
  }

  function clearV(grid, R, C, c, rA, rB) {
    if (c < 0 || c >= C) return true;
    const lo = Math.min(rA, rB) + 1;
    const hi = Math.max(rA, rB) - 1;
    for (let r = lo; r <= hi; r++) {
      if (r >= 0 && r < R && grid[r][c] !== 0) return false;
    }
    return true;
  }

  /**
   * Find the shortest valid <= 2-turn orthogonal path between (r1, c1) and (r2, c2).
   * Path coordinates are in board space (r in [-1..R], c in [-1..C] where -1/R/C is outer border).
   */
  function findConnectionPath(grid, r1, c1, r2, c2) {
    if (r1 === r2 && c1 === c2) return null;
    const R = grid.length;
    const C = grid[0].length;
    const id = grid[r1][c1];
    if (!id || grid[r2][c2] !== id) return null;

    // 1. 0 turns (straight line)
    if (r1 === r2 && clearH(grid, R, C, r1, c1, c2)) {
      return {
        turns: 0,
        dist: Math.abs(c1 - c2),
        path: [[r1, c1], [r2, c2]]
      };
    }
    if (c1 === c2 && clearV(grid, R, C, c1, r1, r2)) {
      return {
        turns: 0,
        dist: Math.abs(r1 - r2),
        path: [[r1, c1], [r2, c2]]
      };
    }

    // 2. 1 turn (L-shape)
    if (r1 !== r2 && c1 !== c2) {
      const dist = Math.abs(r1 - r2) + Math.abs(c1 - c2);
      if (isEmpty(grid, R, C, r1, c2) && clearH(grid, R, C, r1, c1, c2) && clearV(grid, R, C, c2, r1, r2)) {
        return {
          turns: 1,
          dist,
          path: [[r1, c1], [r1, c2], [r2, c2]]
        };
      }
      if (isEmpty(grid, R, C, r2, c1) && clearV(grid, R, C, c1, r1, r2) && clearH(grid, R, C, r2, c1, c2)) {
        return {
          turns: 1,
          dist,
          path: [[r1, c1], [r2, c1], [r2, c2]]
        };
      }
    }

    // 3. 2 turns (U-shape or Z-shape) - choose minimum Manhattan length (preferring interior over outer border)
    let best = null;
    let bestScore = Infinity;

    // 3a. Horizontal -> Vertical -> Horizontal via column cc in [-1..C]
    for (let cc = -1; cc <= C; cc++) {
      if (cc === c1 || cc === c2) continue;
      if (!isEmpty(grid, R, C, r1, cc) || !isEmpty(grid, R, C, r2, cc)) continue;
      if (!clearH(grid, R, C, r1, c1, cc)) continue;
      if (!clearV(grid, R, C, cc, r1, r2)) continue;
      if (!clearH(grid, R, C, r2, cc, c2)) continue;
      const dist = Math.abs(c1 - cc) + Math.abs(r1 - r2) + Math.abs(cc - c2);
      const outsidePenalty = (cc < 0 || cc >= C) ? 0.5 : 0;
      const sc = dist + outsidePenalty;
      if (sc < bestScore) {
        bestScore = sc;
        best = {
          turns: 2,
          dist,
          path: [[r1, c1], [r1, cc], [r2, cc], [r2, c2]]
        };
      }
    }

    // 3b. Vertical -> Horizontal -> Vertical via row rr in [-1..R]
    for (let rr = -1; rr <= R; rr++) {
      if (rr === r1 || rr === r2) continue;
      if (!isEmpty(grid, R, C, rr, c1) || !isEmpty(grid, R, C, rr, c2)) continue;
      if (!clearV(grid, R, C, c1, r1, rr)) continue;
      if (!clearH(grid, R, C, rr, c1, c2)) continue;
      if (!clearV(grid, R, C, c2, rr, r2)) continue;
      const dist = Math.abs(r1 - rr) + Math.abs(c1 - c2) + Math.abs(rr - r2);
      const outsidePenalty = (rr < 0 || rr >= R) ? 0.5 : 0;
      const sc = dist + outsidePenalty;
      if (sc < bestScore) {
        bestScore = sc;
        best = {
          turns: 2,
          dist,
          path: [[r1, c1], [rr, c1], [rr, c2], [r2, c2]]
        };
      }
    }

    return best;
  }

  function applyMoveInPlace(grid, r1, c1, r2, c2, shiftMode) {
    const R = grid.length;
    const C = grid[0].length;
    grid[r1][c1] = 0;
    grid[r2][c2] = 0;

    if (!shiftMode || shiftMode === 'none') return;

    if (shiftMode === 'down') {
      const cols = c1 === c2 ? [c1] : [c1, c2];
      for (const c of cols) {
        let write = R - 1;
        for (let r = R - 1; r >= 0; r--) {
          if (grid[r][c] !== 0) {
            grid[write][c] = grid[r][c];
            if (write !== r) grid[r][c] = 0;
            write--;
          }
        }
        for (let r = write; r >= 0; r--) grid[r][c] = 0;
      }
    } else if (shiftMode === 'up') {
      const cols = c1 === c2 ? [c1] : [c1, c2];
      for (const c of cols) {
        let write = 0;
        for (let r = 0; r < R; r++) {
          if (grid[r][c] !== 0) {
            grid[write][c] = grid[r][c];
            if (write !== r) grid[r][c] = 0;
            write++;
          }
        }
        for (let r = write; r < R; r++) grid[r][c] = 0;
      }
    } else if (shiftMode === 'left') {
      const rows = r1 === r2 ? [r1] : [r1, r2];
      for (const r of rows) {
        let write = 0;
        for (let c = 0; c < C; c++) {
          if (grid[r][c] !== 0) {
            grid[r][write] = grid[r][c];
            if (write !== c) grid[r][c] = 0;
            write++;
          }
        }
        for (let c = write; c < C; c++) grid[r][c] = 0;
      }
    } else if (shiftMode === 'right') {
      const rows = r1 === r2 ? [r1] : [r1, r2];
      for (const r of rows) {
        let write = C - 1;
        for (let c = C - 1; c >= 0; c--) {
          if (grid[r][c] !== 0) {
            grid[r][write] = grid[r][c];
            if (write !== c) grid[r][c] = 0;
            write--;
          }
        }
        for (let c = write; c >= 0; c--) grid[r][c] = 0;
      }
    }
  }

  function applyMove(grid, r1, c1, r2, c2, shiftMode) {
    const next = cloneGrid(grid);
    applyMoveInPlace(next, r1, c1, r2, c2, shiftMode);
    return next;
  }

  function countAdjacentOccupied(grid, R, C, r, c) {
    let cnt = 0;
    if (r > 0 && grid[r - 1][c] !== 0) cnt++;
    if (r + 1 < R && grid[r + 1][c] !== 0) cnt++;
    if (c > 0 && grid[r][c - 1] !== 0) cnt++;
    if (c + 1 < C && grid[r][c + 1] !== 0) cnt++;
    return cnt;
  }

  function findAllConnectablePairs(grid) {
    const R = grid.length;
    const C = grid[0].length;
    const byId = new Map();
    for (let r = 0; r < R; r++) {
      for (let c = 0; c < C; c++) {
        const id = grid[r][c];
        if (!id) continue;
        let list = byId.get(id);
        if (!list) {
          list = [];
          byId.set(id, list);
        }
        list.push([r, c]);
      }
    }

    const pairs = [];
    for (const [id, cells] of byId.entries()) {
      const typeCount = cells.length;
      for (let i = 0; i < typeCount; i++) {
        const [r1, c1] = cells[i];
        for (let j = i + 1; j < typeCount; j++) {
          const [r2, c2] = cells[j];
          const conn = findConnectionPath(grid, r1, c1, r2, c2);
          if (!conn) continue;
          // Heuristic score: lower is better (prefer adjacent, low turns, short distance, freeing dense neighbors)
          const adj1 = countAdjacentOccupied(grid, R, C, r1, c1);
          const adj2 = countAdjacentOccupied(grid, R, C, r2, c2);
          const score =
            (typeCount === 2 ? -25 : 0) +
            conn.turns * 8 +
            conn.dist * 1.15 -
            (adj1 + adj2) * 1.8;
          pairs.push({
            id,
            r1,
            c1,
            r2,
            c2,
            turns: conn.turns,
            dist: conn.dist,
            path: conn.path,
            typeCount,
            score
          });
        }
      }
    }

    pairs.sort((a, b) => a.score - b.score || a.turns - b.turns || a.dist - b.dist || a.r1 - b.r1 || a.c1 - b.c1);
    return pairs;
  }

  // Deterministic PRNG for Zobrist hashing
  function createZobrist(R, C, maxId) {
    let seed = 0x9e3779b9;
    function nextU32() {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return (t ^ (t >>> 14)) >>> 0;
    }
    const slots = R * C;
    const stride = maxId + 1;
    const h1 = new Uint32Array(slots * stride);
    const h2 = new Uint32Array(slots * stride);
    for (let i = 0; i < h1.length; i++) {
      h1[i] = nextU32();
      h2[i] = nextU32();
    }
    return { h1, h2, stride };
  }

  function hashBoard(grid, R, C, zob) {
    let a = 0, b = 0;
    const { h1, h2, stride } = zob;
    for (let r = 0; r < R; r++) {
      const row = grid[r];
      const base = r * C;
      for (let c = 0; c < C; c++) {
        const v = row[c];
        if (v !== 0) {
          const idx = (base + c) * stride + v;
          a = (a ^ h1[idx]) >>> 0;
          b = (b ^ h2[idx]) >>> 0;
        }
      }
    }
    return a * 4294967296 + b;
  }

  /**
   * Solve the Pokemon / Pikachu board to find a complete (zero-shuffle) clearing sequence,
   * or the longest valid clearing sequence if the board has an unavoidable shuffle deadlock.
   */
  function solvePokemonBoard(startGrid, options = {}) {
    const t0 = Date.now();
    const shiftMode = options.shiftMode || 'none';
    const maxTimeMs = options.maxTimeMs || 180;
    const maxNodes = options.maxNodes || 24000;

    const R = startGrid.length;
    const C = startGrid[0].length;
    let remaining = 0;
    let maxId = 0;
    for (let r = 0; r < R; r++) {
      for (let c = 0; c < C; c++) {
        const v = startGrid[r][c];
        if (v > 0) {
          remaining++;
          if (v > maxId) maxId = v;
        }
      }
    }

    const availablePairs = findAllConnectablePairs(startGrid);
    if (remaining === 0) {
      return {
        ok: true,
        solved: true,
        moves: [],
        immediateBatch: [],
        availableNow: 0,
        remainingTiles: 0,
        remainingPairs: 0,
        shiftMode,
        elapsedMs: Date.now() - t0,
        nodesVisited: 0
      };
    }

    if (availablePairs.length === 0) {
      return {
        ok: false,
        solved: false,
        deadlock: true,
        error: 'Bàn cờ hiện không còn cặp nào nối được (cần xáo trộn / Shuffle trong game).',
        moves: [],
        immediateBatch: [],
        availableNow: 0,
        remainingTiles: remaining,
        remainingPairs: Math.floor(remaining / 2),
        shiftMode,
        elapsedMs: Date.now() - t0,
        nodesVisited: 0
      };
    }

    const zob = createZobrist(R, C, Math.max(1, maxId));
    const failedStates = new Set();
    const isStatic = shiftMode === 'none';

    let nodesVisited = 0;
    let timedOut = false;
    let bestPath = [];
    let solvedPath = null;
    const curPath = [];

    function dfs(grid, rem) {
      if (solvedPath) return true;
      if (rem === 0) {
        solvedPath = curPath.slice();
        return true;
      }
      nodesVisited++;
      if (nodesVisited > maxNodes || (nodesVisited % 128 === 0 && Date.now() - t0 > maxTimeMs)) {
        timedOut = true;
        return false;
      }

      const key = hashBoard(grid, R, C, zob);
      if (failedStates.has(key)) return false;

      const pairs = findAllConnectablePairs(grid);
      if (pairs.length === 0) {
        if (curPath.length > bestPath.length) bestPath = curPath.slice();
        failedStates.add(key);
        return false;
      }

      // In static mode, any connectable pair whose icon type has count === 2 is strictly dominant
      // (removing the last 2 tiles of a type only opens space and can never create a deadlock).
      if (isStatic) {
        const dominant = pairs.find((p) => p.typeCount === 2);
        if (dominant) {
          const id = dominant.id;
          grid[dominant.r1][dominant.c1] = 0;
          grid[dominant.r2][dominant.c2] = 0;
          curPath.push(dominant);
          if (curPath.length > bestPath.length) bestPath = curPath.slice();
          const ok = dfs(grid, rem - 2);
          curPath.pop();
          grid[dominant.r1][dominant.c1] = id;
          grid[dominant.r2][dominant.c2] = id;
          if (!ok && !timedOut) failedStates.add(key);
          return ok;
        }
      }

      // Branch over ordered candidate pairs
      const branchLimit = pairs.length > 24 ? 24 : pairs.length;
      for (let i = 0; i < branchLimit; i++) {
        const mv = pairs[i];
        curPath.push(mv);
        if (curPath.length > bestPath.length) bestPath = curPath.slice();

        let ok = false;
        if (isStatic) {
          grid[mv.r1][mv.c1] = 0;
          grid[mv.r2][mv.c2] = 0;
          ok = dfs(grid, rem - 2);
          grid[mv.r1][mv.c1] = mv.id;
          grid[mv.r2][mv.c2] = mv.id;
        } else {
          const nextGrid = applyMove(grid, mv.r1, mv.c1, mv.r2, mv.c2, shiftMode);
          ok = dfs(nextGrid, rem - 2);
        }

        curPath.pop();
        if (ok) return true;
        if (timedOut) return false;
      }

      if (!timedOut) failedStates.add(key);
      return false;
    }

    const workGrid = cloneGrid(startGrid);
    dfs(workGrid, remaining);

    const rawMoves = solvedPath || bestPath;
    const moves = rawMoves.map((m, idx) => ({
      step: idx + 1,
      id: m.id,
      r1: m.r1,
      c1: m.c1,
      r2: m.r2,
      c2: m.c2,
      turns: m.turns,
      dist: m.dist,
      path: m.path
    }));

    // Build simultaneous clickable batch for ultra-fast Live Capture gameplay:
    // Include up to 5 leading moves from the winning sequence; tag whether each is
    // IMMEDIATELY connectable right now on startGrid vs unlocked after previous move(s).
    const immediateBatch = [];
    const usedCells = new Set();
    for (let i = 0; i < Math.min(moves.length, 6); i++) {
      const m = moves[i];
      const k1 = m.r1 * C + m.c1;
      const k2 = m.r2 * C + m.c2;
      if (usedCells.has(k1) || usedCells.has(k2)) break;
      const nowConn = findConnectionPath(startGrid, m.r1, m.c1, m.r2, m.c2);
      usedCells.add(k1);
      usedCells.add(k2);
      immediateBatch.push({
        ...m,
        readyNow: Boolean(nowConn),
        nowPath: nowConn ? nowConn.path : m.path
      });
      // In gravity shift modes, coordinates shift after move #1, so only move #1 has fixed coordinates
      if (!isStatic) break;
    }

    return {
      ok: moves.length > 0,
      solved: Boolean(solvedPath),
      deadlock: false,
      moves,
      immediateBatch,
      availablePairs,
      availableNow: availablePairs.length,
      remainingTiles: remaining,
      remainingPairs: Math.floor(remaining / 2),
      shiftMode,
      timedOut,
      elapsedMs: Date.now() - t0,
      nodesVisited
    };
  }

  return {
    findConnectionPath,
    findAllConnectablePairs,
    applyMove,
    solvePokemonBoard
  };
});
