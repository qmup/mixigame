/**
 * unblock_solver.js - Exact Shortest-Path BFS Solver for Unblock Matrix (Rush Hour)
 * Guarantees the mathematically minimum number of moves:
 *  - countMode = 'slide' (default): sliding one block any valid distance counts as 1 move (standard Unblock Me / Matrix).
 *  - countMode = 'step': moving one block by 1 cell counts as 1 step.
 * Works in Browser and Node.js. Zero external dependencies.
 */

(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.UnblockSolver = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function validateBlocks(blocks, N = 6) {
    if (!blocks || blocks.length === 0) {
      return { valid: false, error: 'Chưa có khối nào trên bàn chơi.' };
    }
    const targetIdx = blocks.findIndex((b) => b.isTarget);
    if (targetIdx === -1) {
      return { valid: false, error: 'Chưa xác định khối mục tiêu (đỏ/cam). Hãy bấm chọn khối mục tiêu.' };
    }

    const occ = Array.from({ length: N }, () => new Int32Array(N).fill(-1));
    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i];
      if (b.length < 1 || b.length > N) {
        return { valid: false, error: `Khối #${b.label} có độ dài không hợp lệ (${b.length}).` };
      }
      for (let k = 0; k < b.length; k++) {
        const r = b.orient === 'H' ? b.r : b.r + k;
        const c = b.orient === 'H' ? b.c + k : b.c;
        if (r < 0 || r >= N || c < 0 || c >= N) {
          return { valid: false, error: `Khối #${b.label} bị vượt ra ngoài lưới ${N}×${N}.` };
        }
        if (occ[r][c] !== -1) {
          return { valid: false, error: `Khối #${b.label} và khối #${blocks[occ[r][c]].label} bị đè nhau tại ô (${r + 1}, ${c + 1}).` };
        }
        occ[r][c] = i;
      }
    }
    return { valid: true, targetIdx };
  }

  function encodePositions(pos) {
    let s = '';
    for (let i = 0; i < pos.length; i++) {
      s += String.fromCharCode(48 + pos[i]);
    }
    return s;
  }

  function solve(blocks, options = {}) {
    const t0 = Date.now();
    const N = options.gridSize || 6;
    const countMode = options.countMode || 'slide'; // 'slide' | 'step'
    const maxVisited = options.maxVisited || 500000;

    const val = validateBlocks(blocks, N);
    if (!val.valid) {
      return { solved: false, error: val.error };
    }

    const K = blocks.length;
    const targetIdx = val.targetIdx;
    const targetGoalPos = N - blocks[targetIdx].length;

    const orientH = blocks.map((b) => b.orient === 'H');
    const fixed = blocks.map((b) => (b.orient === 'H' ? b.r : b.c));
    const lens = blocks.map((b) => b.length);
    const startPos = Uint8Array.from(blocks.map((b) => (b.orient === 'H' ? b.c : b.r)));

    const startKey = encodePositions(startPos);
    if (startPos[targetIdx] === targetGoalPos) {
      return {
        solved: true,
        optimal: true,
        moves: [],
        visited: 1,
        elapsedMs: Date.now() - t0
      };
    }

    // Compact BFS queue using parallel arrays for minimal GC pressure
    const qPos = [startPos];
    const qParent = [-1];
    const qMoveBlock = [-1];
    const qMoveDelta = [0];
    const visited = new Set([startKey]);
    const grid = new Int8Array(N * N);

    let head = 0;
    while (head < qPos.length) {
      const pos = qPos[head];

      // Build occupancy grid
      grid.fill(-1);
      for (let i = 0; i < K; i++) {
        const p = pos[i];
        const f = fixed[i];
        const ln = lens[i];
        if (orientH[i]) {
          const rowOff = f * N;
          for (let k = 0; k < ln; k++) grid[rowOff + p + k] = i;
        } else {
          for (let k = 0; k < ln; k++) grid[(p + k) * N + f] = i;
        }
      }

      // Generate all legal slides
      for (let i = 0; i < K; i++) {
        const p = pos[i];
        const f = fixed[i];
        const ln = lens[i];
        const isH = orientH[i];

        // Backward slides: -1, -2, ...
        for (let step = 1; step <= p; step++) {
          const checkIdx = isH ? (f * N + (p - step)) : ((p - step) * N + f);
          if (grid[checkIdx] !== -1) break;

          const nxt = Uint8Array.from(pos);
          nxt[i] = p - step;
          const key = encodePositions(nxt);
          if (!visited.has(key)) {
            visited.add(key);
            const nodeIdx = qPos.length;
            qPos.push(nxt);
            qParent.push(head);
            qMoveBlock.push(i);
            qMoveDelta.push(-step);

            if (i === targetIdx && nxt[i] === targetGoalPos) {
              return buildSolution(nodeIdx, qParent, qMoveBlock, qMoveDelta, blocks, visited.size, t0);
            }
            if (visited.size >= maxVisited) {
              return { solved: false, limitReached: true, visited: visited.size, error: 'Vượt quá giới hạn trạng thái tìm kiếm.' };
            }
          }
          if (countMode === 'step') break;
        }

        // Forward slides: +1, +2, ...
        const maxFwd = N - (p + ln);
        for (let step = 1; step <= maxFwd; step++) {
          const checkIdx = isH ? (f * N + (p + ln - 1 + step)) : ((p + ln - 1 + step) * N + f);
          if (grid[checkIdx] !== -1) break;

          const nxt = Uint8Array.from(pos);
          nxt[i] = p + step;
          const key = encodePositions(nxt);
          if (!visited.has(key)) {
            visited.add(key);
            const nodeIdx = qPos.length;
            qPos.push(nxt);
            qParent.push(head);
            qMoveBlock.push(i);
            qMoveDelta.push(step);

            if (i === targetIdx && nxt[i] === targetGoalPos) {
              return buildSolution(nodeIdx, qParent, qMoveBlock, qMoveDelta, blocks, visited.size, t0);
            }
            if (visited.size >= maxVisited) {
              return { solved: false, limitReached: true, visited: visited.size, error: 'Vượt quá giới hạn trạng thái tìm kiếm.' };
            }
          }
          if (countMode === 'step') break;
        }
      }

      head++;
    }

    return {
      solved: false,
      unsolvable: true,
      visited: visited.size,
      elapsedMs: Date.now() - t0,
      error: `Không thể giải bàn chơi này (đã duyệt toàn bộ ${visited.size.toLocaleString()} trạng thái). Hãy kiểm tra lại xem có khối nào bị nhận diện sai không.`
    };
  }

  function buildSolution(goalNodeIdx, qParent, qMoveBlock, qMoveDelta, blocks, visitedCount, t0) {
    const raw = [];
    let cur = goalNodeIdx;
    while (cur > 0) {
      raw.push({ blockIdx: qMoveBlock[cur], delta: qMoveDelta[cur] });
      cur = qParent[cur];
    }
    raw.reverse();

    const moves = raw.map((m, idx) => {
      const b = blocks[m.blockIdx];
      const dirText = b.orient === 'H'
        ? (m.delta > 0 ? 'Phải' : 'Trái')
        : (m.delta > 0 ? 'Xuống' : 'Lên');
      const dirArrow = b.orient === 'H'
        ? (m.delta > 0 ? '→' : '←')
        : (m.delta > 0 ? '↓' : '↑');
      return {
        step: idx + 1,
        blockIdx: m.blockIdx,
        blockLabel: b.label,
        orient: b.orient,
        delta: m.delta,
        distance: Math.abs(m.delta),
        dirText,
        dirArrow
      };
    });

    return {
      solved: true,
      optimal: true,
      moves,
      visited: visitedCount,
      elapsedMs: Date.now() - t0
    };
  }

  function simulateStates(blocks, moves) {
    // Returns array of states [0..moves.length], each state is array of { ...block, r, c }
    const states = [blocks.map((b) => ({ ...b }))];
    const cur = blocks.map((b) => ({ ...b }));
    for (const mv of moves) {
      const b = cur[mv.blockIdx];
      if (b.orient === 'H') b.c += mv.delta;
      else b.r += mv.delta;
      states.push(cur.map((x) => ({ ...x })));
    }
    return states;
  }

  return {
    solve,
    validateBlocks,
    simulateStates
  };
});
