/**
 * sokoban_solver.js - Exact Optimal Sokoban (Đẩy Thùng) Solver
 * Supports:
 *  - mode = 'steps' (default): Guaranteed minimum total steps (walk + push = 1 step), tie-broken by fewer pushes.
 *  - mode = 'pushes': Guaranteed minimum total pushes (with canonical player-component pruning + BFS walk reconstruction).
 *  - Automatic lossless dead-square detection (reverse-push BFS) & 2x2 freeze deadlock pruning.
 *  - Exact minimum-weight perfect matching heuristic (bitmask DP for K <= 12 boxes).
 * Works in Browser and Node.js. Zero external dependencies.
 */

(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.SokobanSolver = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DIRS = [
    { dr: -1, dc: 0, dir: 'U', walkCode: 'u', pushCode: 'U', arrow: '↑', text: 'Lên' },
    { dr: 1, dc: 0, dir: 'D', walkCode: 'd', pushCode: 'D', arrow: '↓', text: 'Xuống' },
    { dr: 0, dc: -1, dir: 'L', walkCode: 'l', pushCode: 'L', arrow: '←', text: 'Trái' },
    { dr: 0, dc: 1, dir: 'R', walkCode: 'r', pushCode: 'R', arrow: '→', text: 'Phải' }
  ];

  const INF = 1e9;

  // --- Binary Min-Heap ---
  class MinHeap {
    constructor(cmp) {
      this.a = [];
      this.cmp = cmp;
    }
    get size() {
      return this.a.length;
    }
    push(x) {
      const a = this.a;
      a.push(x);
      let i = a.length - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (this.cmp(a[i], a[p]) >= 0) break;
        const t = a[i]; a[i] = a[p]; a[p] = t;
        i = p;
      }
    }
    pop() {
      const a = this.a;
      const top = a[0];
      const last = a.pop();
      if (a.length > 0) {
        a[0] = last;
        let i = 0;
        const n = a.length;
        while (true) {
          let s = i;
          const l = (i << 1) + 1;
          const r = l + 1;
          if (l < n && this.cmp(a[l], a[s]) < 0) s = l;
          if (r < n && this.cmp(a[r], a[s]) < 0) s = r;
          if (s === i) break;
          const t = a[i]; a[i] = a[s]; a[s] = t;
          i = s;
        }
      }
      return top;
    }
  }

  function cloneGrid(grid) {
    return grid.map((row) => row.slice());
  }

  function parseBoard(grid) {
    const R = grid.length;
    const C = R > 0 ? grid[0].length : 0;
    const N = R * C;
    const walls = new Uint8Array(N);
    const isGoal = new Uint8Array(N);
    const goals = [];
    const boxes = [];
    let player = -1;
    let playerCount = 0;

    for (let r = 0; r < R; r++) {
      for (let c = 0; c < C; c++) {
        const ch = grid[r][c];
        const idx = r * C + c;
        if (ch === '#') {
          walls[idx] = 1;
        } else if (ch === '$') {
          boxes.push(idx);
        } else if (ch === '*') {
          boxes.push(idx);
          isGoal[idx] = 1;
          goals.push(idx);
        } else if (ch === '.') {
          isGoal[idx] = 1;
          goals.push(idx);
        } else if (ch === '@') {
          player = idx;
          playerCount++;
        } else if (ch === '+') {
          player = idx;
          playerCount++;
          isGoal[idx] = 1;
          goals.push(idx);
        }
      }
    }

    boxes.sort((a, b) => a - b);
    goals.sort((a, b) => a - b);
    return { R, C, N, walls, isGoal, goals, boxes, player, playerCount };
  }

  function validateGrid(grid) {
    const b = parseBoard(grid);
    if (b.R < 3 || b.C < 3) return { ok: false, error: 'Bản đồ quá nhỏ.' };
    if (b.playerCount !== 1) {
      return { ok: false, error: `Cần đúng 1 nhân vật trên bản đồ (hiện có ${b.playerCount}).` };
    }
    if (b.boxes.length === 0) {
      return { ok: false, error: 'Chưa có thùng nào trên bản đồ.' };
    }
    if (b.boxes.length !== b.goals.length) {
      return {
        ok: false,
        error: `Số thùng (${b.boxes.length}) phải bằng số đích (${b.goals.length}). Hãy thêm/sửa đích (hoặc đặt Nhân vật trên đích +).`
      };
    }
    return { ok: true, board: b };
  }

  // Reverse-push BFS from every goal: exact minimum pushes for 1 box to reach goal g + dead-square table
  function precomputeGoalDistances(board) {
    const { R, C, N, walls, goals } = board;
    const K = goals.length;
    const boxDist = new Array(K);
    const live = new Uint8Array(N);

    for (let g = 0; g < K; g++) {
      const dist = new Int32Array(N).fill(INF);
      const gIdx = goals[g];
      dist[gIdx] = 0;
      live[gIdx] = 1;
      const q = [gIdx];
      let head = 0;

      while (head < q.length) {
        const cur = q[head++];
        const r = (cur / C) | 0;
        const c = cur % C;
        const cd = dist[cur];

        for (let d = 0; d < 4; d++) {
          const { dr, dc } = DIRS[d];
          // Reverse pull: box was at (pr, pc), player stood at (ppr, ppc) to push it into (r, c)
          const pr = r - dr;
          const pc = c - dc;
          const ppr = r - 2 * dr;
          const ppc = c - 2 * dc;
          if (pr < 0 || pr >= R || pc < 0 || pc >= C) continue;
          if (ppr < 0 || ppr >= R || ppc < 0 || ppc >= C) continue;
          const pIdx = pr * C + pc;
          const ppIdx = ppr * C + ppc;
          if (walls[pIdx] || walls[ppIdx]) continue;
          if (dist[pIdx] > cd + 1) {
            dist[pIdx] = cd + 1;
            live[pIdx] = 1;
            q.push(pIdx);
          }
        }
      }
      boxDist[g] = dist;
    }

    return { boxDist, live };
  }

  // Lossless 2x2 freeze deadlock check around pushed box at (nr, nc)
  function isFreeze2x2(board, boxSet, nr, nc) {
    const { R, C, walls, isGoal } = board;
    const isBlocked = (r, c) => {
      if (r < 0 || r >= R || c < 0 || c >= C) return 2; // wall
      const idx = r * C + c;
      if (walls[idx]) return 2;
      if (boxSet[idx]) return 1; // box
      return 0;
    };

    for (let dr = -1; dr <= 0; dr++) {
      for (let dc = -1; dc <= 0; dc++) {
        const r0 = nr + dr;
        const c0 = nc + dc;
        const s00 = isBlocked(r0, c0);
        if (!s00) continue;
        const s01 = isBlocked(r0, c0 + 1);
        if (!s01) continue;
        const s10 = isBlocked(r0 + 1, c0);
        if (!s10) continue;
        const s11 = isBlocked(r0 + 1, c0 + 1);
        if (!s11) continue;

        // All 4 cells in this 2x2 are walls or boxes -> frozen forever.
        // Deadlock if ANY box inside this 2x2 is NOT on a goal.
        const coords = [
          [r0, c0, s00],
          [r0, c0 + 1, s01],
          [r0 + 1, c0, s10],
          [r0 + 1, c0 + 1, s11]
        ];
        for (let i = 0; i < 4; i++) {
          if (coords[i][2] === 1) {
            const idx = coords[i][0] * C + coords[i][1];
            if (!isGoal[idx]) return true;
          }
        }
      }
    }
    return false;
  }

  // Exact admissible minimum-weight perfect matching between K boxes and K goals
  function minMatchingHeuristic(boxes, boxDist, dpBuf) {
    const K = boxes.length;
    if (K === 0) return 0;

    if (K <= 12) {
      const size = 1 << K;
      const dp = dpBuf;
      dp.fill(INF, 0, size);
      dp[0] = 0;

      for (let mask = 0; mask < size - 1; mask++) {
        const cur = dp[mask];
        if (cur >= INF) continue;
        // Count set bits -> next box index i
        let x = mask;
        let i = 0;
        while (x) { x &= x - 1; i++; }
        const bIdx = boxes[i];
        for (let g = 0; g < K; g++) {
          if (mask & (1 << g)) continue;
          const d = boxDist[g][bIdx];
          if (d >= INF) continue;
          const nmask = mask | (1 << g);
          const cand = cur + d;
          if (cand < dp[nmask]) dp[nmask] = cand;
        }
      }
      return dp[size - 1];
    }

    // Admissible fallback for huge K > 12: max(sum of min goal per box, sum of min box per goal)
    let sumB = 0;
    for (let i = 0; i < K; i++) {
      let best = INF;
      for (let g = 0; g < K; g++) {
        const d = boxDist[g][boxes[i]];
        if (d < best) best = d;
      }
      if (best >= INF) return INF;
      sumB += best;
    }
    let sumG = 0;
    for (let g = 0; g < K; g++) {
      let best = INF;
      for (let i = 0; i < K; i++) {
        const d = boxDist[g][boxes[i]];
        if (d < best) best = d;
      }
      if (best >= INF) return INF;
      sumG += best;
    }
    return Math.max(sumB, sumG);
  }

  function allOnGoals(boxes, isGoal) {
    for (let i = 0; i < boxes.length; i++) {
      if (!isGoal[boxes[i]]) return false;
    }
    return true;
  }

  function makeBoxKey(boxes) {
    let s = '';
    for (let i = 0; i < boxes.length; i++) {
      if (i > 0) s += ',';
      s += boxes[i];
    }
    return s;
  }

  // Insert-sort a single moved box into a copy of sorted boxes array
  function replaceBoxSorted(boxes, oldIdx, newIdx) {
    const out = boxes.slice();
    let pos = -1;
    for (let i = 0; i < out.length; i++) {
      if (out[i] === oldIdx) { pos = i; break; }
    }
    out[pos] = newIdx;
    while (pos > 0 && out[pos] < out[pos - 1]) {
      const t = out[pos]; out[pos] = out[pos - 1]; out[pos - 1] = t;
      pos--;
    }
    while (pos + 1 < out.length && out[pos] > out[pos + 1]) {
      const t = out[pos]; out[pos] = out[pos + 1]; out[pos + 1] = t;
      pos++;
    }
    return out;
  }

  // BFS reachable player component + shortest walk path reconstruction
  function playerReachInfo(board, boxes, startPlayer) {
    const { R, C, N, walls } = board;
    const blocked = new Uint8Array(N);
    for (let i = 0; i < N; i++) blocked[i] = walls[i];
    for (let i = 0; i < boxes.length; i++) blocked[boxes[i]] = 1;

    const dist = new Int32Array(N).fill(-1);
    const parent = new Int32Array(N).fill(-1);
    const parentDir = new Int8Array(N).fill(-1);
    const q = [startPlayer];
    dist[startPlayer] = 0;
    let minCell = startPlayer;
    let head = 0;

    while (head < q.length) {
      const u = q[head++];
      if (u < minCell) minCell = u;
      const r = (u / C) | 0;
      const c = u % C;
      const du = dist[u];

      for (let d = 0; d < 4; d++) {
        const nr = r + DIRS[d].dr;
        const nc = c + DIRS[d].dc;
        if (nr < 0 || nr >= R || nc < 0 || nc >= C) continue;
        const v = nr * C + nc;
        if (blocked[v] || dist[v] !== -1) continue;
        dist[v] = du + 1;
        parent[v] = u;
        parentDir[v] = d;
        q.push(v);
      }
    }

    return { dist, parent, parentDir, minCell };
  }

  function buildMoveRecord(stepNum, C, fromIdx, dirIdx, isPush) {
    const d = DIRS[dirIdx];
    const fromR = (fromIdx / C) | 0;
    const fromC = fromIdx % C;
    const toR = fromR + d.dr;
    const toC = fromC + d.dc;
    return {
      step: stepNum,
      dir: d.dir,
      code: isPush ? d.pushCode : d.walkCode,
      arrow: d.arrow,
      dirText: d.text,
      isPush,
      fromR,
      fromC,
      toR,
      toC,
      boxFromR: isPush ? toR : null,
      boxFromC: isPush ? toC : null,
      boxToR: isPush ? toR + d.dr : null,
      boxToC: isPush ? toC + d.dc : null
    };
  }

  function groupMoves(moves) {
    const groups = [];
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      const prev = groups.length > 0 ? groups[groups.length - 1] : null;
      if (prev && prev.dir === m.dir && prev.isPush === m.isPush) {
        prev.count++;
        prev.endStep = m.step;
      } else {
        groups.push({
          index: groups.length + 1,
          dir: m.dir,
          arrow: m.arrow,
          dirText: m.dirText,
          isPush: m.isPush,
          count: 1,
          startStep: m.step,
          endStep: m.step
        });
      }
    }
    return groups;
  }

  function simulateStates(initialGrid, moves) {
    const states = [cloneGrid(initialGrid)];
    let cur = cloneGrid(initialGrid);

    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      cur = cloneGrid(cur);

      // Clear player from (fromR, fromC)
      cur[m.fromR][m.fromC] = cur[m.fromR][m.fromC] === '+' ? '.' : ' ';

      if (m.isPush) {
        // Move box from (toR, toC) -> (boxToR, boxToC)
        const wasBoxOnGoal = cur[m.toR][m.toC] === '*';
        const destCell = cur[m.boxToR][m.boxToC];
        cur[m.boxToR][m.boxToC] = destCell === '.' ? '*' : '$';
        cur[m.toR][m.toC] = wasBoxOnGoal ? '+' : '@';
      } else {
        const destCell = cur[m.toR][m.toC];
        cur[m.toR][m.toC] = destCell === '.' ? '+' : '@';
      }

      states.push(cur);
    }
    return states;
  }

  // --- Core A* Engine: Step-Optimal Mode ---
  function runStepsAStar(board, pre, maxNodes) {
    const { R, C, N, walls, isGoal, boxes: initBoxes, player: initPlayer } = board;
    const { boxDist, live } = pre;
    const K = initBoxes.length;
    const dpBuf = K <= 12 ? new Int32Array(1 << K) : null;
    const boxSet = new Uint8Array(N);

    const calcH = (player, boxes) => {
      const hBox = minMatchingHeuristic(boxes, boxDist, dpBuf);
      if (hBox >= INF) return INF;
      if (hBox === 0) return 0;
      // Provably admissible player walk lower bound: before ANY first push,
      // player must reach a cell adjacent to at least one box.
      const pr = (player / C) | 0;
      const pc = player % C;
      let minD = INF;
      for (let i = 0; i < boxes.length; i++) {
        const b = boxes[i];
        const d = Math.abs(pr - ((b / C) | 0)) + Math.abs(pc - (b % C));
        if (d < minD) minD = d;
      }
      return hBox + Math.max(0, minD - 1);
    };

    if (allOnGoals(initBoxes, isGoal)) {
      return { solved: true, moves: [], pushes: 0, expanded: 0 };
    }

    const h0 = calcH(initPlayer, initBoxes);
    if (h0 >= INF) {
      return { solved: false, reason: 'unsolvable', expanded: 0 };
    }

    const heap = new MinHeap((a, b) => {
      if (a.f !== b.f) return a.f - b.f;
      if (a.pushes !== b.pushes) return a.pushes - b.pushes;
      return b.g - a.g;
    });

    const bestCost = new Map();
    const nodes = [];

    const startKey = initPlayer + ':' + makeBoxKey(initBoxes);
    bestCost.set(startKey, 0);
    nodes.push({ parent: -1, fromIdx: -1, dirIdx: -1, isPush: false });
    heap.push({ f: h0, g: 0, pushes: 0, player: initPlayer, boxes: initBoxes, nodeId: 0 });

    let expanded = 0;

    while (heap.size > 0) {
      const cur = heap.pop();
      const curKey = cur.player + ':' + makeBoxKey(cur.boxes);
      const curPacked = cur.g * 10000 + cur.pushes;
      const recorded = bestCost.get(curKey);
      if (recorded !== undefined && curPacked > recorded) continue;

      if (allOnGoals(cur.boxes, isGoal)) {
        // Reconstruct moves
        const raw = [];
        let nid = cur.nodeId;
        while (nid > 0) {
          const nd = nodes[nid];
          raw.push(nd);
          nid = nd.parent;
        }
        raw.reverse();
        const moves = raw.map((nd, i) => buildMoveRecord(i + 1, C, nd.fromIdx, nd.dirIdx, nd.isPush));
        return { solved: true, moves, pushes: cur.pushes, expanded };
      }

      expanded++;
      if (expanded >= maxNodes) {
        return { solved: false, reason: 'limit', expanded };
      }

      const boxes = cur.boxes;
      for (let i = 0; i < boxes.length; i++) boxSet[boxes[i]] = 1;

      const pr = (cur.player / C) | 0;
      const pc = cur.player % C;

      for (let d = 0; d < 4; d++) {
        const nr = pr + DIRS[d].dr;
        const nc = pc + DIRS[d].dc;
        if (nr < 0 || nr >= R || nc < 0 || nc >= C) continue;
        const nIdx = nr * C + nc;
        if (walls[nIdx]) continue;

        if (boxSet[nIdx]) {
          // Attempt push
          const br = nr + DIRS[d].dr;
          const bc = nc + DIRS[d].dc;
          if (br < 0 || br >= R || bc < 0 || bc >= C) continue;
          const bIdx = br * C + bc;
          if (walls[bIdx] || boxSet[bIdx] || !live[bIdx]) continue;

          // Temporarily move box in boxSet for 2x2 freeze deadlock test
          boxSet[nIdx] = 0;
          boxSet[bIdx] = 1;
          const frozen = isFreeze2x2(board, boxSet, br, bc);
          boxSet[bIdx] = 0;
          boxSet[nIdx] = 1;
          if (frozen) continue;

          const nextBoxes = replaceBoxSorted(boxes, nIdx, bIdx);
          const ng = cur.g + 1;
          const nPushes = cur.pushes + 1;
          const nPacked = ng * 10000 + nPushes;
          const nKey = nIdx + ':' + makeBoxKey(nextBoxes);
          const prevG = bestCost.get(nKey);
          if (prevG !== undefined && nPacked >= prevG) continue;

          const h = calcH(nIdx, nextBoxes);
          if (h >= INF) continue;

          bestCost.set(nKey, nPacked);
          const nodeId = nodes.length;
          nodes.push({ parent: cur.nodeId, fromIdx: cur.player, dirIdx: d, isPush: true });
          heap.push({ f: ng + h, g: ng, pushes: nPushes, player: nIdx, boxes: nextBoxes, nodeId });
        } else {
          // Walk step
          const ng = cur.g + 1;
          const nPacked = ng * 10000 + cur.pushes;
          const nKey = nIdx + ':' + makeBoxKey(boxes);
          const prevG = bestCost.get(nKey);
          if (prevG !== undefined && nPacked >= prevG) continue;

          const h = calcH(nIdx, boxes);
          if (h >= INF) continue;

          bestCost.set(nKey, nPacked);
          const nodeId = nodes.length;
          nodes.push({ parent: cur.nodeId, fromIdx: cur.player, dirIdx: d, isPush: false });
          heap.push({ f: ng + h, g: ng, pushes: cur.pushes, player: nIdx, boxes, nodeId });
        }
      }

      for (let i = 0; i < boxes.length; i++) boxSet[boxes[i]] = 0;
    }

    return { solved: false, reason: 'unsolvable', expanded };
  }

  // --- Core A* Engine: Push-Optimal Mode (Canonical Player Component) ---
  function runPushesAStar(board, pre, maxNodes) {
    const { R, C, N, walls, isGoal, boxes: initBoxes, player: initPlayer } = board;
    const { boxDist, live } = pre;
    const K = initBoxes.length;
    const dpBuf = K <= 12 ? new Int32Array(1 << K) : null;
    const boxSet = new Uint8Array(N);

    if (allOnGoals(initBoxes, isGoal)) {
      return { solved: true, moves: [], pushes: 0, expanded: 0 };
    }

    const h0 = minMatchingHeuristic(initBoxes, boxDist, dpBuf);
    if (h0 >= INF) {
      return { solved: false, reason: 'unsolvable', expanded: 0 };
    }

    const initReach = playerReachInfo(board, initBoxes, initPlayer);
    const heap = new MinHeap((a, b) => {
      if (a.f !== b.f) return a.f - b.f;
      if (a.steps !== b.steps) return a.steps - b.steps;
      return b.pushes - a.pushes;
    });

    const bestPush = new Map();
    const nodes = [];
    const startKey = initReach.minCell + ':' + makeBoxKey(initBoxes);
    bestPush.set(startKey, 0);
    nodes.push({ parent: -1, boxFrom: -1, pushFrom: -1, dirIdx: -1, boxes: initBoxes, player: initPlayer });
    heap.push({ f: h0, pushes: 0, steps: 0, player: initPlayer, boxes: initBoxes, canon: initReach.minCell, nodeId: 0 });

    let expanded = 0;

    while (heap.size > 0) {
      const cur = heap.pop();
      const curKey = cur.canon + ':' + makeBoxKey(cur.boxes);
      const curPacked = cur.pushes * 100000 + cur.steps;
      const recorded = bestPush.get(curKey);
      if (recorded !== undefined && curPacked > recorded) continue;

      if (allOnGoals(cur.boxes, isGoal)) {
        // Reconstruct push chain + exact shortest walk paths between pushes
        const pushChain = [];
        let nid = cur.nodeId;
        while (nid > 0) {
          pushChain.push(nodes[nid]);
          nid = nodes[nid].parent;
        }
        pushChain.reverse();

        const moves = [];
        let pPos = initPlayer;
        let curBoxes = initBoxes;
        for (let i = 0; i < pushChain.length; i++) {
          const step = pushChain[i];
          const reach = playerReachInfo(board, curBoxes, pPos);
          // Reconstruct walk from pPos -> step.pushFrom
          const walkDirs = [];
          let u = step.pushFrom;
          while (u !== pPos) {
            const dIdx = reach.parentDir[u];
            const pu = reach.parent[u];
            walkDirs.push({ fromIdx: pu, dirIdx: dIdx });
            u = pu;
          }
          walkDirs.reverse();
          for (let j = 0; j < walkDirs.length; j++) {
            moves.push(buildMoveRecord(moves.length + 1, C, walkDirs[j].fromIdx, walkDirs[j].dirIdx, false));
          }
          // Append the push itself
          moves.push(buildMoveRecord(moves.length + 1, C, step.pushFrom, step.dirIdx, true));
          pPos = step.boxFrom;
          curBoxes = step.boxes;
        }

        return { solved: true, moves, pushes: cur.pushes, expanded };
      }

      expanded++;
      if (expanded >= maxNodes) {
        return { solved: false, reason: 'limit', expanded };
      }

      const boxes = cur.boxes;
      const reach = playerReachInfo(board, boxes, cur.player);
      for (let i = 0; i < boxes.length; i++) boxSet[boxes[i]] = 1;

      for (let bi = 0; bi < boxes.length; bi++) {
        const bIdx = boxes[bi];
        const br = (bIdx / C) | 0;
        const bc = bIdx % C;

        for (let d = 0; d < 4; d++) {
          const { dr, dc } = DIRS[d];
          const fromR = br - dr;
          const fromC = bc - dc;
          const toR = br + dr;
          const toC = bc + dc;
          if (fromR < 0 || fromR >= R || fromC < 0 || fromC >= C) continue;
          if (toR < 0 || toR >= R || toC < 0 || toC >= C) continue;

          const pushFrom = fromR * C + fromC;
          if (reach.dist[pushFrom] === -1) continue;

          const pushTo = toR * C + toC;
          if (walls[pushTo] || boxSet[pushTo] || !live[pushTo]) continue;

          boxSet[bIdx] = 0;
          boxSet[pushTo] = 1;
          const frozen = isFreeze2x2(board, boxSet, toR, toC);
          boxSet[pushTo] = 0;
          boxSet[bIdx] = 1;
          if (frozen) continue;

          const nextBoxes = replaceBoxSorted(boxes, bIdx, pushTo);
          const nextReach = playerReachInfo(board, nextBoxes, bIdx);
          const nPushes = cur.pushes + 1;
          const nSteps = cur.steps + reach.dist[pushFrom] + 1;
          const nPacked = nPushes * 100000 + nSteps;
          const nKey = nextReach.minCell + ':' + makeBoxKey(nextBoxes);
          const prevP = bestPush.get(nKey);
          if (prevP !== undefined && nPacked >= prevP) continue;

          const h = minMatchingHeuristic(nextBoxes, boxDist, dpBuf);
          if (h >= INF) continue;

          bestPush.set(nKey, nPacked);
          const nodeId = nodes.length;
          nodes.push({ parent: cur.nodeId, boxFrom: bIdx, pushFrom, dirIdx: d, boxes: nextBoxes, player: bIdx });
          heap.push({
            f: nPushes + h,
            pushes: nPushes,
            steps: nSteps,
            player: bIdx,
            boxes: nextBoxes,
            canon: nextReach.minCell,
            nodeId
          });
        }
      }

      for (let i = 0; i < boxes.length; i++) boxSet[boxes[i]] = 0;
    }

    return { solved: false, reason: 'unsolvable', expanded };
  }

  function solveSokoban(grid, options = {}) {
    const mode = options.mode === 'pushes' ? 'pushes' : 'steps';
    const maxNodes = options.maxNodes || 260000;
    const t0 = Date.now();

    const check = validateGrid(grid);
    if (!check.ok) {
      return { solved: false, error: check.error };
    }

    const board = check.board;
    const pre = precomputeGoalDistances(board);

    let res;
    let effectiveMode = mode;
    let fallbackUsed = false;

    if (mode === 'steps') {
      res = runStepsAStar(board, pre, maxNodes);
      if (!res.solved && res.reason === 'limit') {
        // Automatic fallback to push-optimal canonical search for huge boards
        res = runPushesAStar(board, pre, Math.max(180000, maxNodes));
        effectiveMode = 'pushes';
        fallbackUsed = true;
      }
    } else {
      res = runPushesAStar(board, pre, maxNodes);
    }

    const elapsedMs = Date.now() - t0;
    if (!res.solved) {
      const error = res.reason === 'limit'
        ? `Màn chơi quá phức tạp (vượt ${res.expanded.toLocaleString()} trạng thái). Thử chuyển sang chế độ "Ít lần đẩy nhất" hoặc kiểm tra lại bản đồ.`
        : 'Bản đồ này không có lời giải hợp lệ (hãy kiểm tra tường, thùng và vị trí đích trên bản đồ).';
      return {
        solved: false,
        error,
        expanded: res.expanded,
        elapsedMs
      };
    }

    const groupedMoves = groupMoves(res.moves);
    const lurd = res.moves.map((m) => m.code).join('');

    return {
      solved: true,
      mode: effectiveMode,
      requestedMode: mode,
      fallbackUsed,
      totalSteps: res.moves.length,
      totalPushes: res.pushes,
      moves: res.moves,
      groupedMoves,
      lurd,
      expanded: res.expanded,
      elapsedMs
    };
  }

  function solveSokobanAsync(grid, options = {}) {
    return new Promise((resolve) => {
      setTimeout(() => {
        resolve(solveSokoban(grid, options));
      }, 10);
    });
  }

  return {
    DIRS,
    cloneGrid,
    parseBoard,
    validateGrid,
    groupMoves,
    simulateStates,
    solveSokoban,
    solveSokobanAsync
  };
});
