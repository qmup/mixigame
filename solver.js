/**
 * solver.js - Optimal Water Sort Puzzle Solver (A* with Consistent Admissible Heuristic)
 * Guarantees the shortest move sequence in exact mode (weight = 1.0),
 * with optional weighted-A* fallback for extremely large 14+ color boards.
 * Works in both Browser and Node.js. Zero external dependencies.
 */

(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.WaterSortSolver = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  class MinHeap {
    constructor() {
      this.data = [];
    }
    get size() {
      return this.data.length;
    }
    push(item) {
      const a = this.data;
      a.push(item);
      let i = a.length - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (this._less(a[i], a[p])) {
          const tmp = a[i]; a[i] = a[p]; a[p] = tmp;
          i = p;
        } else {
          break;
        }
      }
    }
    pop() {
      const a = this.data;
      if (a.length === 0) return null;
      const top = a[0];
      const last = a.pop();
      if (a.length > 0) {
        a[0] = last;
        let i = 0;
        const n = a.length;
        while (true) {
          let l = (i << 1) + 1;
          let r = l + 1;
          let best = i;
          if (l < n && this._less(a[l], a[best])) best = l;
          if (r < n && this._less(a[r], a[best])) best = r;
          if (best !== i) {
            const tmp = a[i]; a[i] = a[best]; a[best] = tmp;
            i = best;
          } else {
            break;
          }
        }
      }
      return top;
    }
    _less(a, b) {
      // Lower f first; tie-break by lower h (deeper g) for faster goal convergence!
      if (a.f !== b.f) return a.f < b.f;
      if (a.h !== b.h) return a.h < b.h;
      return a.id < b.id;
    }
  }

  // Encode tube (array of small ints 0..31) as a compact string for ultra-fast hashing & sorting
  function encodeTube(tube) {
    let s = '';
    for (let i = 0; i < tube.length; i++) {
      s += String.fromCharCode(65 + tube[i]);
    }
    return s;
  }

  function canonicalKey(tubes) {
    return tubes.slice().sort().join('|');
  }

  function isTubeDone(t, cap) {
    if (t.length !== cap) return false;
    const c = t.charCodeAt(0);
    for (let i = 1; i < cap; i++) {
      if (t.charCodeAt(i) !== c) return false;
    }
    return true;
  }

  function isTubeMono(t) {
    if (t.length <= 1) return true;
    const c = t.charCodeAt(0);
    for (let i = 1; i < t.length; i++) {
      if (t.charCodeAt(i) !== c) return false;
    }
    return true;
  }

  function isGoalFull(tubes, cap) {
    for (let i = 0; i < tubes.length; i++) {
      const t = tubes[i];
      if (t.length === 0) continue;
      if (!isTubeDone(t, cap)) return false;
    }
    return true;
  }

  function isGoalMono(tubes) {
    for (let i = 0; i < tubes.length; i++) {
      if (!isTubeMono(tubes[i])) return false;
    }
    return true;
  }

  /**
   * Consistent, 100% admissible heuristic for Water Sort (standard full-tube goal):
   *   h(s) = (R(s) - C) + z(s)
   * where:
   *   R(s) = total number of contiguous monochromatic runs across all tubes
   *   C    = total number of distinct colors present in the puzzle
   *   z(s) = number of colors that do NOT appear at the bottom (index 0) of any tube
   *
   * Proof of consistency (Δh >= -1 on every legal move):
   * - Pouring onto non-empty same color: ΔR ∈ {-1, 0}, Δz >= 0  =>  Δh >= -1.
   * - Pouring into empty tube:           ΔR = 0,       Δz >= -1 =>  Δh >= -1.
   * - At goal: R = C and z = 0 => h = 0.
   */
  function heuristicFull(tubes, numColors) {
    let runs = 0;
    let bottomMask = 0;
    let bottomCount = 0;
    // Use bitmask when numColors <= 30 (always true in Water Sort)
    for (let i = 0; i < tubes.length; i++) {
      const t = tubes[i];
      const len = t.length;
      if (len === 0) continue;
      runs++;
      const bCode = t.charCodeAt(0) - 65;
      const bit = 1 << bCode;
      if ((bottomMask & bit) === 0) {
        bottomMask |= bit;
        bottomCount++;
      }
      for (let k = 1; k < len; k++) {
        if (t.charCodeAt(k) !== t.charCodeAt(k - 1)) runs++;
      }
    }
    const z = numColors - bottomCount;
    return (runs - numColors) + z;
  }

  function heuristicMono(tubes) {
    // Lower bound when split colors across tubes are allowed:
    // Every color transition inside a tube requires at least 1 move to clear top run,
    // and at most 1 transition is removed per move.
    let transitions = 0;
    for (let i = 0; i < tubes.length; i++) {
      const t = tubes[i];
      for (let k = 1; k < t.length; k++) {
        if (t.charCodeAt(k) !== t.charCodeAt(k - 1)) transitions++;
      }
    }
    return transitions;
  }

  function validateBoard(tubesInt, capacity = 4) {
    const counts = new Map();
    for (const t of tubesInt) {
      if (t.length > capacity) {
        return { valid: false, error: `Có ống nghiệm chứa quá ${capacity} lớp màu.` };
      }
      for (const c of t) {
        counts.set(c, (counts.get(c) || 0) + 1);
      }
    }
    if (counts.size === 0) {
      return { valid: false, error: 'Bảng trống, chưa có dữ liệu màu.' };
    }
    for (const [c, cnt] of counts.entries()) {
      if (cnt !== capacity) {
        return {
          valid: false,
          error: `Màu #${c + 1} đang có ${cnt} ô (cần đúng ${capacity} ô). Hãy chỉnh lại màu trước khi giải.`
        };
      }
    }
    return { valid: true, numColors: counts.size };
  }

  function reconstructPath(node) {
    const moves = [];
    let cur = node;
    while (cur && cur.parent) {
      moves.push(cur.move);
      cur = cur.parent;
    }
    moves.reverse();
    return moves;
  }

  function generateMoves(tubes, cap, allowPartial = true) {
    const n = tubes.length;
    const out = [];
    for (let i = 0; i < n; i++) {
      const ti = tubes[i];
      const lenI = ti.length;
      if (lenI === 0) continue;
      if (isTubeDone(ti, cap)) continue;

      const topChar = ti.charCodeAt(lenI - 1);
      let run = 1;
      while (run < lenI && ti.charCodeAt(lenI - 1 - run) === topChar) run++;
      const monoI = (run === lenI);

      let triedEmpty = false;
      for (let j = 0; j < n; j++) {
        if (i === j) continue;
        const tj = tubes[j];
        const lenJ = tj.length;
        const space = cap - lenJ;
        if (space === 0) continue;

        if (lenJ === 0) {
          // Moving a monochromatic tube into an empty tube is always a symmetry no-op
          if (monoI) continue;
          if (triedEmpty) continue;
          triedEmpty = true;
        } else {
          if (tj.charCodeAt(lenJ - 1) !== topChar) continue;
        }

        if (!allowPartial && run > space) continue;
        const amt = run < space ? run : space;
        const chunk = ti.slice(lenI - amt);
        const nextTubes = tubes.slice();
        nextTubes[i] = ti.slice(0, lenI - amt);
        nextTubes[j] = tj + chunk;
        out.push({
          from: i,
          to: j,
          amount: amt,
          color: topChar - 65,
          tubes: nextTubes
        });
      }
    }
    return out;
  }

  function runAStarSync(initialEncoded, numColors, opts) {
    const cap = opts.capacity || 4;
    const weight = opts.weight || 1.0;
    const maxNodes = opts.maxNodes || 300000;
    const goalMode = opts.goalMode || 'full'; // 'full' | 'mono'
    const allowPartial = opts.allowPartial !== false;

    const t0 = Date.now();
    const goalFn = goalMode === 'mono' ? (s) => isGoalMono(s) : (s) => isGoalFull(s, cap);
    const hFn = goalMode === 'mono' ? (s) => heuristicMono(s) : (s) => heuristicFull(s, numColors);

    const startKey = canonicalKey(initialEncoded);
    const bestG = new Map();
    bestG.set(startKey, 0);

    const heap = new MinHeap();
    const h0 = hFn(initialEncoded);
    let nextId = 1;
    heap.push({
      f: h0 * weight,
      g: 0,
      h: h0,
      id: 0,
      tubes: initialEncoded,
      parent: null,
      move: null
    });

    let expanded = 0;
    while (heap.size > 0) {
      const node = heap.pop();
      const key = canonicalKey(node.tubes);
      const recordedG = bestG.get(key);
      if (recordedG !== undefined && node.g > recordedG) continue;

      if (goalFn(node.tubes)) {
        const moves = reconstructPath(node);
        return {
          solved: true,
          optimal: weight === 1.0,
          moves,
          finalTubes: node.tubes.map((t) => Array.from(t, (ch) => ch.charCodeAt(0) - 65)),
          expanded,
          visited: bestG.size,
          elapsedMs: Date.now() - t0
        };
      }

      expanded++;
      if (expanded >= maxNodes) {
        return {
          solved: false,
          limitReached: true,
          expanded,
          visited: bestG.size,
          elapsedMs: Date.now() - t0
        };
      }

      const nexts = generateMoves(node.tubes, cap, allowPartial);
      const ng = node.g + 1;
      for (let k = 0; k < nexts.length; k++) {
        const mv = nexts[k];
        const nk = canonicalKey(mv.tubes);
        const prevG = bestG.get(nk);
        if (prevG === undefined || ng < prevG) {
          bestG.set(nk, ng);
          const nh = hFn(mv.tubes);
          heap.push({
            f: ng + nh * weight,
            g: ng,
            h: nh,
            id: nextId++,
            tubes: mv.tubes,
            parent: node,
            move: { from: mv.from, to: mv.to, amount: mv.amount, color: mv.color }
          });
        }
      }
    }

    return {
      solved: false,
      unsolvable: true,
      expanded,
      visited: bestG.size,
      elapsedMs: Date.now() - t0
    };
  }

  function solve(tubesInt, options = {}) {
    const cap = options.capacity || 4;
    const val = validateBoard(tubesInt, cap);
    if (!val.valid) {
      return { solved: false, error: val.error };
    }

    // Remap color IDs tightly to 0..C-1 internally, map back on output
    const uniq = Array.from(new Set(tubesInt.flat())).sort((a, b) => a - b);
    const toCompact = new Map(uniq.map((c, idx) => [c, idx]));
    const compactTubes = tubesInt.map((t) => encodeTube(t.map((c) => toCompact.get(c))));

    const maxNodes = options.maxNodes || 250000;
    let res = runAStarSync(compactTubes, uniq.length, {
      ...options,
      weight: 1.0,
      maxNodes
    });

    // If exact search hits budget on an unusually huge puzzle, automatically fallback to Weighted A*
    if (!res.solved && res.limitReached && options.allowFallback !== false) {
      const fastRes = runAStarSync(compactTubes, uniq.length, {
        ...options,
        weight: 1.6,
        maxNodes: options.fallbackMaxNodes || 250000
      });
      if (fastRes.solved) {
        res = {
          ...fastRes,
          optimal: false,
          note: 'Màn chơi có không gian trạng thái rất lớn, đã chuyển sang chế độ A* nhanh (gần tối ưu).'
        };
      }
    }

    if (res.solved) {
      res.moves = res.moves.map((m) => ({
        ...m,
        color: uniq[m.color]
      }));
      res.finalTubes = res.finalTubes.map((t) => t.map((c) => uniq[c]));
    }
    return res;
  }

  // Non-blocking async wrapper for browser UI (yields to event loop periodically)
  function solveAsync(tubesInt, options = {}, onProgress = null) {
    return new Promise((resolve) => {
      const cap = options.capacity || 4;
      const val = validateBoard(tubesInt, cap);
      if (!val.valid) {
        resolve({ solved: false, error: val.error });
        return;
      }

      const uniq = Array.from(new Set(tubesInt.flat())).sort((a, b) => a - b);
      const toCompact = new Map(uniq.map((c, idx) => [c, idx]));
      const compactTubes = tubesInt.map((t) => encodeTube(t.map((c) => toCompact.get(c))));
      const goalMode = options.goalMode || 'full';
      const allowPartial = options.allowPartial !== false;
      const maxNodes = options.maxNodes || 250000;

      function runPhase(weight, phaseMaxNodes, onDone) {
        const t0 = Date.now();
        const goalFn = goalMode === 'mono' ? (s) => isGoalMono(s) : (s) => isGoalFull(s, cap);
        const hFn = goalMode === 'mono' ? (s) => heuristicMono(s) : (s) => heuristicFull(s, uniq.length);
        const startKey = canonicalKey(compactTubes);
        const bestG = new Map();
        bestG.set(startKey, 0);

        const heap = new MinHeap();
        const h0 = hFn(compactTubes);
        let nextId = 1;
        heap.push({ f: h0 * weight, g: 0, h: h0, id: 0, tubes: compactTubes, parent: null, move: null });

        let expanded = 0;
        const CHUNK = 6000;

        function tick() {
          let steps = 0;
          while (heap.size > 0 && steps < CHUNK) {
            const node = heap.pop();
            const key = canonicalKey(node.tubes);
            const recordedG = bestG.get(key);
            if (recordedG !== undefined && node.g > recordedG) continue;

            if (goalFn(node.tubes)) {
              const moves = reconstructPath(node).map((m) => ({ ...m, color: uniq[m.color] }));
              const finalTubes = node.tubes.map((t) => Array.from(t, (ch) => uniq[ch.charCodeAt(0) - 65]));
              onDone({
                solved: true,
                optimal: weight === 1.0,
                moves,
                finalTubes,
                expanded,
                visited: bestG.size,
                elapsedMs: Date.now() - t0
              });
              return;
            }

            expanded++;
            steps++;
            if (expanded >= phaseMaxNodes) {
              onDone({ solved: false, limitReached: true, expanded, visited: bestG.size, elapsedMs: Date.now() - t0 });
              return;
            }

            const nexts = generateMoves(node.tubes, cap, allowPartial);
            const ng = node.g + 1;
            for (let k = 0; k < nexts.length; k++) {
              const mv = nexts[k];
              const nk = canonicalKey(mv.tubes);
              const prevG = bestG.get(nk);
              if (prevG === undefined || ng < prevG) {
                bestG.set(nk, ng);
                const nh = hFn(mv.tubes);
                heap.push({
                  f: ng + nh * weight,
                  g: ng,
                  h: nh,
                  id: nextId++,
                  tubes: mv.tubes,
                  parent: node,
                  move: { from: mv.from, to: mv.to, amount: mv.amount, color: mv.color }
                });
              }
            }
          }

          if (heap.size === 0) {
            onDone({ solved: false, unsolvable: true, expanded, visited: bestG.size, elapsedMs: Date.now() - t0 });
            return;
          }

          if (onProgress) onProgress({ expanded, visited: bestG.size, weight });
          setTimeout(tick, 0);
        }

        tick();
      }

      runPhase(1.0, maxNodes, (res) => {
        if (!res.solved && res.limitReached && options.allowFallback !== false) {
          runPhase(1.6, options.fallbackMaxNodes || 250000, (fastRes) => {
            if (fastRes.solved) {
              fastRes.note = 'Không gian trạng thái quá lớn cho vét cạn tối ưu, đã giải bằng A* nhanh (gần tối ưu).';
            }
            resolve(fastRes);
          });
        } else {
          resolve(res);
        }
      });
    });
  }

  function simulateStates(initialTubes, moves) {
    const states = [initialTubes.map((t) => t.slice())];
    const cur = initialTubes.map((t) => t.slice());
    for (const mv of moves) {
      const src = cur[mv.from];
      const dst = cur[mv.to];
      for (let k = 0; k < mv.amount; k++) {
        dst.push(src.pop());
      }
      states.push(cur.map((t) => t.slice()));
    }
    return states;
  }

  return {
    solve,
    solveAsync,
    validateBoard,
    simulateStates
  };
});
