#!/usr/bin/env python3
"""
sokoban_solver.py - Automatic Sokoban (Đẩy Thùng) Screenshot Detector & Optimal A* Solver CLI
Zero third-party dependencies (uses PIL if installed, otherwise macOS built-in `sips` + pure Python BMP reader).

Usage:
  python3 sokoban_solver.py path/to/screenshot.jpg
  python3 sokoban_solver.py path/to/screenshot.jpg --mode pushes
  python3 sokoban_solver.py path/to/screenshot.jpg --rows 7 --cols 8
"""

import argparse
import heapq
import math
import os
import struct
import subprocess
import sys
import tempfile
import time
from collections import deque

DIRS = [
    (-1, 0, 'U', 'u', 'U', '↑', 'Lên'),
    (1, 0, 'D', 'd', 'D', '↓', 'Xuống'),
    (0, -1, 'L', 'l', 'L', '←', 'Trái'),
    (0, 1, 'R', 'r', 'R', '→', 'Phải'),
]
INF = 10**9


def load_image_rgb(path):
    """Return (width, height, get_px(x, y) -> (r, g, b)) using PIL or macOS `sips`."""
    try:
        from PIL import Image
        im = Image.open(path).convert('RGB')
        w, h = im.size
        px = im.load()

        def get_px(x, y):
            cx = max(0, min(w - 1, int(round(x))))
            cy = max(0, min(h - 1, int(round(y))))
            return px[cx, cy]

        return w, h, get_px
    except Exception:
        pass

    tmp_fd, tmp_bmp = tempfile.mkstemp(suffix='.bmp')
    os.close(tmp_fd)
    try:
        subprocess.run(
            ['sips', '-s', 'format', 'bmp', path, '--out', tmp_bmp],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        with open(tmp_bmp, 'rb') as f:
            buf = f.read()
    finally:
        if os.path.exists(tmp_bmp):
            os.remove(tmp_bmp)

    offset = struct.unpack_from('<I', buf, 10)[0]
    w, raw_h = struct.unpack_from('<ii', buf, 18)
    top_down = raw_h < 0
    h = abs(raw_h)
    bpp = struct.unpack_from('<H', buf, 28)[0]
    bytes_pp = bpp // 8
    row_size = ((bpp * w + 31) // 32) * 4

    def get_px(x, y):
        cx = max(0, min(w - 1, int(round(x))))
        cy = max(0, min(h - 1, int(round(y))))
        sy = cy if top_down else (h - 1 - cy)
        p = offset + sy * row_size + cx * bytes_pp
        return buf[p + 2], buf[p + 1], buf[p]

    return w, h, get_px


def luma(rgb):
    return (rgb[0] + rgb[1] + rgb[2]) / 3.0


def median(vals):
    if not vals:
        return 0.0
    s = sorted(vals)
    return s[len(s) // 2]


def detect_sokoban(path, override_rows=0, override_cols=0):
    w, h, get_px = load_image_rgb(path)

    # 1. Estimate background luma from left/right margins
    bg_vals = []
    mx1 = max(4, int(round(w * 0.02)))
    mx2 = min(w - 5, int(round(w * 0.98)))
    for y in range(int(h * 0.15), int(h * 0.85), 10):
        bg_vals.append(luma(get_px(mx1, y)))
        bg_vals.append(luma(get_px(mx2, y)))
    bg_luma = median(bg_vals)

    # 2. Skip top HUD divider bar if present
    y_start = int(round(h * 0.015))
    hud_x0 = int(round(w * 0.10))
    hud_x1 = int(round(w * 0.90))
    for y in range(int(h * 0.025), int(h * 0.14)):
        bright = 0
        gap = 0
        tot = 0
        for x in range(hud_x0, hud_x1, 4):
            tot += 1
            if luma(get_px(x, y)) > bg_luma + 16:
                bright += 1
            if luma(get_px(x, y + 6)) < bg_luma + 12:
                gap += 1
        if tot > 0 and bright / tot > 0.72 and gap / tot > 0.72:
            y_start = y + 8

    # 3. Project bright brick/object pixels to locate outer brick frame
    x_lo = int(round(w * 0.025))
    x_hi = int(round(w * 0.975))
    y_hi = int(round(h * 0.985))
    x_proj = [0] * w
    y_proj = [0] * h
    for y in range(y_start, y_hi, 2):
        for x in range(x_lo, x_hi, 2):
            if luma(get_px(x, y)) > bg_luma + 28:
                x_proj[x] += 2
                y_proj[y] += 2

    bx0 = next((x for x in range(x_lo, x_hi) if x_proj[x] > h * 0.14), -1)
    bx1 = next((x + 1 for x in range(x_hi - 1, x_lo - 1, -1) if x_proj[x] > h * 0.14), -1)
    by0 = next((y for y in range(y_start, y_hi) if y_proj[y] > w * 0.14), -1)
    by1 = next((y + 1 for y in range(y_hi - 1, y_start - 1, -1) if y_proj[y] > w * 0.14), -1)

    if bx0 < 0 or by0 < 0 or (bx1 - bx0) < w * 0.25 or (by1 - by0) < h * 0.25:
        raise RuntimeError('Không phát hiện được khung bản đồ Đẩy Thùng trong ảnh.')

    bw = bx1 - bx0
    bh = by1 - by0

    # 4. Auto-detect square-cell grid dimensions (R, C)
    R, C = override_rows, override_cols
    if not R or not C:
        best_rc = None
        best_sc = -1e9
        for cand_c in range(5, 17):
            cw = bw / cand_c
            cand_r = round(bh / cw)
            if cand_r < 4 or cand_r > 16:
                continue
            ch = bh / cand_r
            sq_err = abs(cw - ch) / max(cw, ch)
            if sq_err > 0.065:
                continue

            v_sum = 0.0
            for k in range(1, cand_c):
                sx = bx0 + k * cw
                ys_probe = [by0 + ch * 0.35, by0 + ch * 0.65, by1 - ch * 0.35, by1 - ch * 0.65]
                d_sum = 0.0
                for yr in ys_probe:
                    s_min = min(luma(get_px(sx + dx, yr)) for dx in range(-2, 3))
                    in_avg = 0.5 * (luma(get_px(sx - cw * 0.25, yr)) + luma(get_px(sx + cw * 0.25, yr)))
                    d_sum += (in_avg - s_min)
                v_sum += d_sum / len(ys_probe)

            h_sum = 0.0
            for k in range(1, cand_r):
                sy = by0 + k * ch
                xs_probe = [bx0 + cw * 0.35, bx0 + cw * 0.65, bx1 - cw * 0.35, bx1 - cw * 0.65]
                d_sum = 0.0
                for xr in xs_probe:
                    s_min = min(luma(get_px(xr, sy + dy)) for dy in range(-2, 3))
                    in_avg = 0.5 * (luma(get_px(xr, sy - ch * 0.25)) + luma(get_px(xr, sy + ch * 0.25)))
                    d_sum += (in_avg - s_min)
                h_sum += d_sum / len(xs_probe)

            seam_sc = 0.5 * (v_sum / max(1, cand_c - 1) + h_sum / max(1, cand_r - 1))
            sc = seam_sc - sq_err * 300.0
            if sc > best_sc:
                best_sc = sc
                best_rc = (cand_r, cand_c)

        R, C = best_rc if best_rc else (7, 8)

    cw = bw / C
    ch = bh / R
    rad = min(cw, ch)
    step = max(2, int(round(rad * 0.045)))
    in_lim = int(round(rad * 0.20))
    out_lim = int(round(rad * 0.42))

    # 5. Classify tiles
    grid = [[' '] * C for _ in range(R)]
    player_pos = None
    for r in range(R):
        for c in range(C):
            cx = bx0 + (c + 0.5) * cw
            cy = by0 + (r + 0.5) * ch

            ir = ig = ib = in_cnt = 0
            for dy in range(-in_lim, in_lim + 1, step):
                for dx in range(-in_lim, in_lim + 1, step):
                    pr, pg, pb = get_px(cx + dx, cy + dy)
                    ir += pr
                    ig += pg
                    ib += pb
                    in_cnt += 1
            ir /= max(1, in_cnt)
            ig /= max(1, in_cnt)
            ib /= max(1, in_cnt)

            or_ = og = ob = out_cnt = 0
            for dy in range(-out_lim, out_lim + 1, step):
                for dx in range(-out_lim, out_lim + 1, step):
                    d = math.hypot(dx, dy) / rad
                    if 0.26 <= d <= 0.41:
                        pr, pg, pb = get_px(cx + dx, cy + dy)
                        or_ += pr
                        og += pg
                        ob += pb
                        out_cnt += 1
            or_ /= max(1, out_cnt)
            og /= max(1, out_cnt)
            ob /= max(1, out_cnt)

            tile = ' '
            if ir > 150 and (ir - ib) > 75 and or_ > 105:
                tile = '$'
            elif ib > 160 and ig > 140 and ir < 115 and (ib - ir) > 90:
                tile = '@'
                player_pos = (r, c)
            elif ig > 135 and (ig - ir) > 65 and og > 100 and (og - or_) > 42:
                tile = '*'
            elif ig > 82 and (ig - ir) > 55 and og < 82:
                tile = '.'
            elif (or_ + og + ob) > 180 and (ir + ig + ib) > 180 and (max(or_, og, ob) - min(or_, og, ob)) < 78:
                tile = '#'
            grid[r][c] = tile

    # 6. Auto-infer hidden goal under player (+) when boxes == goals + 1
    box_count = sum(1 for row in grid for ch_t in row if ch_t in ('$', '*'))
    goal_count = sum(1 for row in grid for ch_t in row if ch_t in ('.', '*', '+'))
    inferred_goal = False
    if box_count == goal_count + 1 and player_pos and grid[player_pos[0]][player_pos[1]] == '@':
        grid[player_pos[0]][player_pos[1]] = '+'
        goal_count += 1
        inferred_goal = True

    return {
        'rows': R,
        'cols': C,
        'grid': grid,
        'box_count': box_count,
        'goal_count': goal_count,
        'inferred_goal': inferred_goal,
    }


def precompute_goals(R, C, walls, goals):
    N = R * C
    box_dist = []
    live = [False] * N
    for g_idx in goals:
        dist = [INF] * N
        dist[g_idx] = 0
        live[g_idx] = True
        q = deque([g_idx])
        while q:
            cur = q.popleft()
            r, c = divmod(cur, C)
            cd = dist[cur]
            for dr, dc, *_ in DIRS:
                pr, pc = r - dr, c - dc
                ppr, ppc = r - 2 * dr, c - 2 * dc
                if not (0 <= pr < R and 0 <= pc < C and 0 <= ppr < R and 0 <= ppc < C):
                    continue
                p_idx = pr * C + pc
                pp_idx = ppr * C + ppc
                if walls[p_idx] or walls[pp_idx]:
                    continue
                if dist[p_idx] > cd + 1:
                    dist[p_idx] = cd + 1
                    live[p_idx] = True
                    q.append(p_idx)
        box_dist.append(dist)
    return box_dist, live


def is_freeze_2x2(R, C, walls, is_goal, box_set, nr, nc):
    def blocked(r, c):
        if r < 0 or r >= R or c < 0 or c >= C:
            return 2
        idx = r * C + c
        if walls[idx]:
            return 2
        if idx in box_set:
            return 1
        return 0

    for dr in (-1, 0):
        for dc in (-1, 0):
            r0, c0 = nr + dr, nc + dc
            cells = [
                (r0, c0, blocked(r0, c0)),
                (r0, c0 + 1, blocked(r0, c0 + 1)),
                (r0 + 1, c0, blocked(r0 + 1, c0)),
                (r0 + 1, c0 + 1, blocked(r0 + 1, c0 + 1)),
            ]
            if all(s > 0 for _, _, s in cells):
                for rr, cc, s in cells:
                    if s == 1 and not is_goal[rr * C + cc]:
                        return True
    return False


def min_matching(boxes, box_dist):
    K = len(boxes)
    if K == 0:
        return 0
    if K <= 12:
        size = 1 << K
        dp = [INF] * size
        dp[0] = 0
        for mask in range(size - 1):
            cur = dp[mask]
            if cur >= INF:
                continue
            i = mask.bit_count()
            b_idx = boxes[i]
            for g in range(K):
                if mask & (1 << g):
                    continue
                d = box_dist[g][b_idx]
                if d >= INF:
                    continue
                nm = mask | (1 << g)
                cand = cur + d
                if cand < dp[nm]:
                    dp[nm] = cand
        return dp[size - 1]

    sum_b = 0
    for b in boxes:
        best = min(box_dist[g][b] for g in range(K))
        if best >= INF:
            return INF
        sum_b += best
    sum_g = 0
    for g in range(K):
        best = min(box_dist[g][b] for b in boxes)
        if best >= INF:
            return INF
        sum_g += best
    return max(sum_b, sum_g)


def player_reach(R, C, walls, boxes_set, start):
    dist = {start: 0}
    parent = {}
    q = deque([start])
    min_cell = start
    while q:
        u = q.popleft()
        if u < min_cell:
            min_cell = u
        r, c = divmod(u, C)
        du = dist[u]
        for d_idx, (dr, dc, *_) in enumerate(DIRS):
            nr, nc = r + dr, c + dc
            if 0 <= nr < R and 0 <= nc < C:
                v = nr * C + nc
                if not walls[v] and v not in boxes_set and v not in dist:
                    dist[v] = du + 1
                    parent[v] = (u, d_idx)
                    q.append(v)
    return dist, parent, min_cell


def solve_sokoban(grid, mode='steps', max_nodes=260000):
    R = len(grid)
    C = len(grid[0])
    N = R * C
    walls = [False] * N
    is_goal = [False] * N
    goals = []
    boxes = []
    player = -1

    for r in range(R):
        for c in range(C):
            idx = r * C + c
            ch = grid[r][c]
            if ch == '#':
                walls[idx] = True
            elif ch == '$':
                boxes.append(idx)
            elif ch == '*':
                boxes.append(idx)
                is_goal[idx] = True
                goals.append(idx)
            elif ch == '.':
                is_goal[idx] = True
                goals.append(idx)
            elif ch == '@':
                player = idx
            elif ch == '+':
                player = idx
                is_goal[idx] = True
                goals.append(idx)

    if player < 0 or len(boxes) != len(goals) or not boxes:
        raise RuntimeError(f'Bản đồ không hợp lệ (thùng={len(boxes)}, đích={len(goals)}, nhân vật={player >= 0}).')

    boxes_t = tuple(sorted(boxes))
    goals.sort()
    box_dist, live = precompute_goals(R, C, walls, goals)
    t0 = time.perf_counter()

    def run_steps():
        if all(is_goal[b] for b in boxes_t):
            return [], 0, 0

        def calc_h(p, b_tup):
            hb = min_matching(b_tup, box_dist)
            if hb >= INF:
                return INF
            if hb == 0:
                return 0
            pr, pc = divmod(p, C)
            min_d = min(abs(pr - (b // C)) + abs(pc - (b % C)) for b in b_tup)
            return hb + max(0, min_d - 1)

        h0 = calc_h(player, boxes_t)
        if h0 >= INF:
            return None, 0, 0

        pq = [(h0, 0, 0, player, boxes_t, 0)]
        best = {(player, boxes_t): 0}
        nodes = [(-1, -1, -1, False)]
        expanded = 0

        while pq:
            f, g, pushes, p, b_tup, nid = heapq.heappop(pq)
            packed = g * 10000 + pushes
            if packed > best.get((p, b_tup), INF):
                continue
            if all(is_goal[b] for b in b_tup):
                raw = []
                cur = nid
                while cur > 0:
                    par, fidx, didx, is_push = nodes[cur]
                    raw.append((fidx, didx, is_push))
                    cur = par
                raw.reverse()
                return raw, pushes, expanded

            expanded += 1
            if expanded >= max_nodes:
                return 'LIMIT', 0, expanded

            b_set = set(b_tup)
            pr, pc = divmod(p, C)
            for d_idx, (dr, dc, *_) in enumerate(DIRS):
                nr, nc = pr + dr, pc + dc
                if not (0 <= nr < R and 0 <= nc < C):
                    continue
                n_idx = nr * C + nc
                if walls[n_idx]:
                    continue

                if n_idx in b_set:
                    br, bc = nr + dr, nc + dc
                    if not (0 <= br < R and 0 <= bc < C):
                        continue
                    b_idx = br * C + bc
                    if walls[b_idx] or b_idx in b_set or not live[b_idx]:
                        continue
                    nb_set = (b_set - {n_idx}) | {b_idx}
                    if is_freeze_2x2(R, C, walls, is_goal, nb_set, br, bc):
                        continue
                    nb_tup = tuple(sorted(nb_set))
                    ng, np_ = g + 1, pushes + 1
                    n_packed = ng * 10000 + np_
                    key = (n_idx, nb_tup)
                    if n_packed >= best.get(key, INF):
                        continue
                    h = calc_h(n_idx, nb_tup)
                    if h >= INF:
                        continue
                    best[key] = n_packed
                    new_id = len(nodes)
                    nodes.append((nid, p, d_idx, True))
                    heapq.heappush(pq, (ng + h, ng, np_, n_idx, nb_tup, new_id))
                else:
                    ng = g + 1
                    n_packed = ng * 10000 + pushes
                    key = (n_idx, b_tup)
                    if n_packed >= best.get(key, INF):
                        continue
                    h = calc_h(n_idx, b_tup)
                    if h >= INF:
                        continue
                    best[key] = n_packed
                    new_id = len(nodes)
                    nodes.append((nid, p, d_idx, False))
                    heapq.heappush(pq, (ng + h, ng, pushes, n_idx, b_tup, new_id))

        return None, 0, expanded

    def run_pushes():
        if all(is_goal[b] for b in boxes_t):
            return [], 0, 0
        h0 = min_matching(boxes_t, box_dist)
        if h0 >= INF:
            return None, 0, 0
        _, _, init_min = player_reach(R, C, walls, set(boxes_t), player)
        pq = [(h0, 0, 0, player, boxes_t, init_min, 0)]
        best = {(init_min, boxes_t): 0}
        nodes = [(-1, -1, -1, -1, boxes_t)]
        expanded = 0

        while pq:
            f, pushes, steps, p, b_tup, canon, nid = heapq.heappop(pq)
            packed = pushes * 100000 + steps
            if packed > best.get((canon, b_tup), INF):
                continue
            if all(is_goal[b] for b in b_tup):
                chain = []
                cur = nid
                while cur > 0:
                    par, b_from, p_from, d_idx, nb = nodes[cur]
                    chain.append((b_from, p_from, d_idx, nb))
                    cur = par
                chain.reverse()

                raw = []
                cp = player
                cb = boxes_t
                for b_from, p_from, d_idx, nb in chain:
                    _, parent, _ = player_reach(R, C, walls, set(cb), cp)
                    walks = []
                    u = p_from
                    while u != cp:
                        pu, wd = parent[u]
                        walks.append((pu, wd, False))
                        u = pu
                    walks.reverse()
                    raw.extend(walks)
                    raw.append((p_from, d_idx, True))
                    cp = b_from
                    cb = nb
                return raw, pushes, expanded

            expanded += 1
            if expanded >= max_nodes:
                return 'LIMIT', 0, expanded

            b_set = set(b_tup)
            dist, _, _ = player_reach(R, C, walls, b_set, p)
            for b_idx in b_tup:
                br, bc = divmod(b_idx, C)
                for d_idx, (dr, dc, *_) in enumerate(DIRS):
                    fr, fc = br - dr, bc - dc
                    tr, tc = br + dr, bc + dc
                    if not (0 <= fr < R and 0 <= fc < C and 0 <= tr < R and 0 <= tc < C):
                        continue
                    p_from = fr * C + fc
                    if p_from not in dist:
                        continue
                    p_to = tr * C + tc
                    if walls[p_to] or p_to in b_set or not live[p_to]:
                        continue
                    nb_set = (b_set - {b_idx}) | {p_to}
                    if is_freeze_2x2(R, C, walls, is_goal, nb_set, tr, tc):
                        continue
                    nb_tup = tuple(sorted(nb_set))
                    _, _, n_canon = player_reach(R, C, walls, nb_set, b_idx)
                    np_ = pushes + 1
                    ns = steps + dist[p_from] + 1
                    n_packed = np_ * 100000 + ns
                    key = (n_canon, nb_tup)
                    if n_packed >= best.get(key, INF):
                        continue
                    h = min_matching(nb_tup, box_dist)
                    if h >= INF:
                        continue
                    best[key] = n_packed
                    new_id = len(nodes)
                    nodes.append((nid, b_idx, p_from, d_idx, nb_tup))
                    heapq.heappush(pq, (np_ + h, np_, ns, b_idx, nb_tup, n_canon, new_id))

        return None, 0, expanded

    eff_mode = mode
    if mode == 'steps':
        raw, pushes, expanded = run_steps()
        if raw == 'LIMIT':
            eff_mode = 'pushes'
            raw, pushes, expanded = run_pushes()
    else:
        raw, pushes, expanded = run_pushes()

    elapsed_ms = (time.perf_counter() - t0) * 1000.0
    if raw is None or raw == 'LIMIT':
        raise RuntimeError(f'Không tìm thấy lời giải (trạng thái={expanded}).')

    moves = []
    for i, (fidx, didx, is_push) in enumerate(raw, 1):
        dr, dc, dir_c, w_code, p_code, arrow, text = DIRS[didx]
        fr, fc = divmod(fidx, C)
        tr, tc = fr + dr, fc + dc
        moves.append({
            'step': i,
            'dir': dir_c,
            'code': p_code if is_push else w_code,
            'arrow': arrow,
            'text': text,
            'is_push': is_push,
            'from': (fr, fc),
            'to': (tr, tc),
            'box_to': (tr + dr, tc + dc) if is_push else None,
        })

    grouped = []
    for m in moves:
        if grouped and grouped[-1]['dir'] == m['dir'] and grouped[-1]['is_push'] == m['is_push']:
            grouped[-1]['count'] += 1
        else:
            grouped.append({
                'dir': m['dir'],
                'arrow': m['arrow'],
                'text': m['text'],
                'is_push': m['is_push'],
                'count': 1,
            })

    return {
        'mode': eff_mode,
        'moves': moves,
        'grouped': grouped,
        'pushes': pushes,
        'expanded': expanded,
        'elapsed_ms': elapsed_ms,
        'lurd': ''.join(m['code'] for m in moves),
    }


def main():
    parser = argparse.ArgumentParser(description='Nhận diện ảnh & Giải tối ưu Đẩy Thùng (Sokoban)')
    parser.add_argument('image', help='Đường dẫn tới ảnh chụp màn chơi Đẩy Thùng')
    parser.add_argument('--mode', choices=['steps', 'pushes'], default='steps', help='Chế độ tối ưu: steps (mặc định) hoặc pushes')
    parser.add_argument('--rows', type=int, default=0, help='Ép số hàng lưới (mặc định: tự động)')
    parser.add_argument('--cols', type=int, default=0, help='Ép số cột lưới (mặc định: tự động)')
    args = parser.parse_args()

    det = detect_sokoban(args.image, args.rows, args.cols)
    print(f"📦 Bản đồ nhận diện: {det['rows']}×{det['cols']} | {det['box_count']} thùng | {det['goal_count']} đích")
    if det['inferred_goal']:
        print("   ↳ Đã tự phát hiện 1 đích ẩn nằm ngay dưới vị trí nhân vật (+).")
    print()
    for row in det['grid']:
        print('  ' + ''.join(row))
    print()

    sol = solve_sokoban(det['grid'], mode=args.mode)
    grouped_str = '  '.join(
        f"{g['arrow']} ĐẨY ×{g['count']}" if g['is_push'] else f"{g['arrow']} ×{g['count']}"
        for g in sol['grouped']
    )
    print(f"⚡ Lời giải tối ưu ({sol['mode']}): {len(sol['moves'])} bước | {sol['pushes']} lần đẩy | {sol['elapsed_ms']:.1f}ms ({sol['expanded']} trạng thái)")
    print(f"⌨️  Chuỗi phím gộp: {grouped_str}")
    print(f"🔤 LURD: {sol['lurd']}\n")
    for m in sol['moves']:
        if m['is_push']:
            br, bc = m['to']
            btr, btc = m['box_to']
            print(f"  {m['step']:2d}. {m['arrow']} ĐẨY {m['text']:5s}  | Thùng ({br+1},{bc+1}) → ({btr+1},{btc+1})")
        else:
            tr, tc = m['to']
            print(f"  {m['step']:2d}. {m['arrow']} Đi  {m['text']:5s}  | → ({tr+1},{tc+1})")


if __name__ == '__main__':
    main()
