#!/usr/bin/env python3
"""
pokemon_solver.py - Automatic Pokemon / Pikachu (Onet Connect) Screenshot Detector & Deadlock-Free Solver CLI.
Zero third-party dependencies (uses PIL if installed, otherwise Windows PowerShell System.Drawing or macOS sips).

Usage:
  python3 pokemon_solver.py path/to/screenshot.jpg
  python3 pokemon_solver.py path/to/screenshot.jpg --shift down
  python3 pokemon_solver.py path/to/screenshot.jpg --rows 8 --cols 12
"""

import argparse
import math
import os
import platform
import struct
import subprocess
import sys
import tempfile
import time


def load_image_rgb(path):
    """Return (width, height, bytearray_rgb) using PIL, Windows PowerShell System.Drawing, or macOS sips."""
    try:
        from PIL import Image
        im = Image.open(path).convert('RGB')
        w, h = im.size
        return w, h, im.tobytes()
    except Exception:
        pass

    tmp_fd, tmp_bmp = tempfile.mkstemp(suffix='.bmp')
    os.close(tmp_fd)
    try:
        if platform.system() == 'Windows':
            ps_cmd = (
                "Add-Type -AssemblyName System.Drawing; "
                f"$b=[System.Drawing.Bitmap]::FromFile('{path.replace(chr(39), chr(39)*2)}'); "
                f"$b.Save('{tmp_bmp.replace(chr(39), chr(39)*2)}', [System.Drawing.Imaging.ImageFormat]::Bmp); "
                "$b.Dispose()"
            )
            subprocess.run(
                ['powershell', '-NoProfile', '-Command', ps_cmd],
                check=True,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
        else:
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

    rgb = bytearray(w * h * 3)
    for y in range(h):
        sy = y if top_down else (h - 1 - y)
        src_row = offset + sy * row_size
        dst_row = y * w * 3
        for x in range(w):
            sp = src_row + x * bytes_pp
            dp = dst_row + x * 3
            rgb[dp] = buf[sp + 2]
            rgb[dp + 1] = buf[sp + 1]
            rgb[dp + 2] = buf[sp]
    return w, h, rgb


def median(vals):
    if not vals:
        return 0
    s = sorted(vals)
    return s[len(s) // 2]


def get_px(rgb, w, h, x, y):
    cx = max(0, min(w - 1, int(round(x))))
    cy = max(0, min(h - 1, int(round(y))))
    p = (cy * w + cx) * 3
    return rgb[p], rgb[p + 1], rgb[p + 2]


def luma(r, g, b):
    return (r * 77 + g * 150 + b * 29) >> 8


def detect_board(rgb, w, h, rows_opt=0, cols_opt=0):
    # Estimate outer background color
    rs, gs, bs = [], [], []
    for i in range(12):
        fy = 0.08 + (i / 11.0) * 0.84
        for x in (2, w - 3):
            r, g, b = get_px(rgb, w, h, x, fy * h)
            rs.append(r); gs.append(g); bs.append(b)
    bg = (median(rs), median(gs), median(bs))
    bg_l = luma(*bg)

    # Project non-background tile pixels to get bounding box
    x_proj = [0] * w
    y_proj = [0] * h
    for y in range(int(h * 0.01), int(h * 0.99), 2):
        row_o = y * w * 3
        for x in range(int(w * 0.01), int(w * 0.99), 2):
            p = row_o + x * 3
            dr = rgb[p] - bg[0]
            dg = rgb[p + 1] - bg[1]
            db = rgb[p + 2] - bg[2]
            if dr * dr + dg * dg + db * db > 1200:
                x_proj[x] += 2
                y_proj[y] += 2

    bx0 = next((x for x in range(w) if x_proj[x] > h * 0.14), -1)
    bx1 = next((x + 1 for x in range(w - 1, -1, -1) if x_proj[x] > h * 0.14), -1)
    by0 = next((y for y in range(h) if y_proj[y] > w * 0.14), -1)
    by1 = next((y + 1 for y in range(h - 1, -1, -1) if y_proj[y] > w * 0.14), -1)
    if bx0 < 0 or by0 < 0 or bx1 - bx0 < 80 or by1 - by0 < 80:
        raise RuntimeError("Khong phat hien duoc khung ban choi Pokemon trong anh.")

    # Skip thin outer container border + inner padding gap (if present) so box aligns tightly to tiles
    def skip_outer_border(proj, start, step, limit, thr):
        saw_dark = False
        for i in range(limit):
            pos = start + i * step
            if pos < 0 or pos >= len(proj):
                break
            if not saw_dark and proj[pos] < thr * 0.35:
                saw_dark = True
            elif saw_dark and proj[pos] >= thr:
                return pos
        return start

    bx0 = skip_outer_border(x_proj, bx0, 1, max(12, int((bx1 - bx0) * 0.03)), h * 0.14)
    bx1 = skip_outer_border(x_proj, bx1 - 1, -1, max(12, int((bx1 - bx0) * 0.03)), h * 0.14) + 1
    by0 = skip_outer_border(y_proj, by0, 1, max(12, int((by1 - by0) * 0.03)), w * 0.14)
    by1 = skip_outer_border(y_proj, by1 - 1, -1, max(12, int((by1 - by0) * 0.03)), w * 0.14) + 1

    bx0 = max(0.0, bx0 - 1.5)
    by0 = max(0.0, by0 - 1.5)
    bx1 = min(float(w), bx1 + 1.5)
    by1 = min(float(h), by1 + 1.5)
    bw = bx1 - bx0
    bh = by1 - by0

    def v_seam(sx, rows, ch):
        total = 0.0
        probes = min(rows, 10)
        for i in range(probes):
            rr = int((i + 0.5) * rows / probes)
            y = by0 + (rr + 0.5) * ch
            s_min = min(luma(*get_px(rgb, w, h, sx + dx, y)) for dx in range(-2, 3))
            l_max = max(luma(*get_px(rgb, w, h, sx - dx, y)) for dx in range(2, 7))
            r_max = max(luma(*get_px(rgb, w, h, sx + dx, y)) for dx in range(2, 7))
            if max(l_max, r_max) > bg_l + 16:
                total += 0.5 * (l_max + r_max) - s_min
        return total / probes

    def h_seam(sy, cols, cw):
        total = 0.0
        probes = min(cols, 12)
        for i in range(probes):
            cc = int((i + 0.5) * cols / probes)
            x = bx0 + (cc + 0.5) * cw
            s_min = min(luma(*get_px(rgb, w, h, x, sy + dy)) for dy in range(-2, 3))
            t_max = max(luma(*get_px(rgb, w, h, x, sy - dy)) for dy in range(2, 7))
            b_max = max(luma(*get_px(rgb, w, h, x, sy + dy)) for dy in range(2, 7))
            if max(t_max, b_max) > bg_l + 16:
                total += 0.5 * (t_max + b_max) - s_min
        return total / probes

    R, C = rows_opt, cols_opt
    if not R or not C:
        best_sc = -1e9
        best_rc = (8, 12)
        for cand_c in range(4, 21):
            cw = bw / cand_c
            if cw < 24:
                continue
            for cand_r in range(4, 17):
                if (cand_r * cand_c) % 2 != 0:
                    continue
                ch = bh / cand_r
                if ch < 24:
                    continue
                sq_err = abs(cw - ch) / max(cw, ch)
                if sq_err > 0.16:
                    continue
                v_mean = sum(v_seam(bx0 + k * cw, cand_r, ch) for k in range(1, cand_c)) / max(1, cand_c - 1)
                h_mean = sum(h_seam(by0 + k * ch, cand_c, cw) for k in range(1, cand_r)) / max(1, cand_r - 1)
                v_mid = sum(v_seam(bx0 + (c + 0.5) * cw, cand_r, ch) for c in range(cand_c)) / cand_c
                h_mid = sum(h_seam(by0 + (r + 0.5) * ch, cand_c, cw) for r in range(cand_r)) / cand_r
                sc = 0.5 * (v_mean + h_mean) - 0.55 * (v_mid + h_mid) - sq_err * 220
                if sc > best_sc:
                    best_sc = sc
                    best_rc = (cand_r, cand_c)
        R, C = best_rc

    cw = bw / C
    ch = bh / R
    S = 16
    tiles = []
    for r in range(R):
        for c in range(C):
            tx = bx0 + c * cw
            ty = by0 + r * ch
            bg_pts = [(0.14, 0.14), (0.86, 0.14), (0.14, 0.86), (0.86, 0.86),
                      (0.50, 0.13), (0.50, 0.87), (0.13, 0.50), (0.87, 0.50)]
            pxs = [get_px(rgb, w, h, tx + fx * cw, ty + fy * ch) for fx, fy in bg_pts]
            tbg = (median([p[0] for p in pxs]), median([p[1] for p in pxs]), median([p[2] for p in pxs]))

            delta = []
            mag = []
            raw_vals = []
            fg_count = 0
            max_d = 0.0
            for gy in range(S):
                y_a = max(0, min(h - 1, int(ty + (0.16 + gy / S * 0.68) * ch)))
                y_b = max(y_a + 1, min(h, int(ty + (0.16 + (gy + 1) / S * 0.68) * ch)))
                for gx in range(S):
                    x_a = max(0, min(w - 1, int(tx + (0.16 + gx / S * 0.68) * cw)))
                    x_b = max(x_a + 1, min(w, int(tx + (0.16 + (gx + 1) / S * 0.68) * cw)))
                    sr = sg = sb = cnt = 0
                    for py in range(y_a, y_b):
                        ro = py * w * 3
                        for px in range(x_a, x_b):
                            idx = ro + px * 3
                            sr += rgb[idx]; sg += rgb[idx + 1]; sb += rgb[idx + 2]
                            cnt += 1
                    rm, gm, bm = sr / cnt, sg / cnt, sb / cnt
                    raw_vals.append((rm, gm, bm))
                    dr, dg, db = rm - tbg[0], gm - tbg[1], bm - tbg[2]
                    delta.append((dr, dg, db))
                    m = math.sqrt(dr * dr + dg * dg + db * db)
                    mag.append(m)
                    if m > max_d:
                        max_d = m
                    if m > 26:
                        fg_count += 1

            n = S * S
            mr = sum(v[0] for v in raw_vals) / n
            mg = sum(v[1] for v in raw_vals) / n
            mb = sum(v[2] for v in raw_vals) / n
            inner_std = math.sqrt(sum((v[0] - mr) ** 2 + (v[1] - mg) ** 2 + (v[2] - mb) ** 2 for v in raw_vals) / n)
            if fg_count >= 10 and inner_std >= 20 and max_d >= 58:
                tiles.append({'r': r, 'c': c, 'delta': delta, 'mag': mag})

    def tile_dist_shift(a, b, dx, dy):
        da, db = a['delta'], b['delta']
        ma, mb = a['mag'], b['mag']
        errs = []
        for y in range(1, S - 1):
            y2 = y + dy
            ra = y * S
            rb = y2 * S
            for x in range(1, S - 1):
                ia = ra + x
                ib = rb + x + dx
                if ma[ia] < 24 and mb[ib] < 24:
                    continue
                dr = da[ia][0] - db[ib][0]
                dg = da[ia][1] - db[ib][1]
                dbb = da[ia][2] - db[ib][2]
                errs.append(math.sqrt(dr * dr + dg * dg + dbb * dbb))
        if len(errs) < 6:
            return 999.0
        errs.sort()
        keep = max(1, int(len(errs) * 0.85))
        return sum(errs[:keep]) / keep

    def tile_dist(a, b):
        best = tile_dist_shift(a, b, 0, 0)
        if best < 12 or best > 58:
            return best
        for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1)):
            d = tile_dist_shift(a, b, dx, dy)
            if d < best:
                best = d
        return best

    n = len(tiles)
    dmat = [[0.0] * n for _ in range(n)]
    for i in range(n):
        for j in range(i + 1, n):
            d = tile_dist(tiles[i], tiles[j])
            dmat[i][j] = dmat[j][i] = d

    clusters = [[i] for i in range(n)]

    def cdist(ca, cb):
        return sum(dmat[i][j] for i in ca for j in cb) / (len(ca) * len(cb))

    while len(clusters) > 1:
        best_i = best_j = -1
        best_d = 1e9
        for i in range(len(clusters)):
            for j in range(i + 1, len(clusters)):
                d = cdist(clusters[i], clusters[j])
                if d < best_d:
                    best_d, best_i, best_j = d, i, j
        if best_d > 33.5:
            break
        clusters[best_i].extend(clusters[best_j])
        clusters.pop(best_j)

    while True:
        odds = [i for i, cl in enumerate(clusters) if len(cl) % 2 == 1]
        if len(odds) < 2:
            break
        best_a = best_b = -1
        best_d = 1e9
        for ii in range(len(odds)):
            for jj in range(ii + 1, len(odds)):
                d = cdist(clusters[odds[ii]], clusters[odds[jj]])
                if d < best_d:
                    best_d, best_a, best_b = d, odds[ii], odds[jj]
        if best_d > 43.0:
            break
        clusters[best_a].extend(clusters[best_b])
        clusters.pop(best_b)

    for cl in clusters:
        cl.sort()
    clusters.sort(key=lambda cl: cl[0])

    grid = [[0] * C for _ in range(R)]
    for cid, cl in enumerate(clusters, 1):
        for idx in cl:
            t = tiles[idx]
            grid[t['r']][t['c']] = cid

    return R, C, grid, len(clusters), sum(1 for cl in clusters if len(cl) % 2 == 1)


def is_empty(grid, R, C, r, c):
    if r < 0 or r >= R or c < 0 or c >= C:
        return True
    return grid[r][c] == 0


def clear_h(grid, R, C, r, c1, c2):
    if r < 0 or r >= R:
        return True
    lo, hi = min(c1, c2) + 1, max(c1, c2) - 1
    for c in range(lo, hi + 1):
        if 0 <= c < C and grid[r][c] != 0:
            return False
    return True


def clear_v(grid, R, C, c, r1, r2):
    if c < 0 or c >= C:
        return True
    lo, hi = min(r1, r2) + 1, max(r1, r2) - 1
    for r in range(lo, hi + 1):
        if 0 <= r < R and grid[r][c] != 0:
            return False
    return True


def find_connection(grid, r1, c1, r2, c2):
    R, C = len(grid), len(grid[0])
    if r1 == r2 and c1 == c2:
        return None
    if not grid[r1][c1] or grid[r1][c1] != grid[r2][c2]:
        return None

    if r1 == r2 and clear_h(grid, R, C, r1, c1, c2):
        return (0, abs(c1 - c2))
    if c1 == c2 and clear_v(grid, R, C, c1, r1, r2):
        return (0, abs(r1 - r2))

    if r1 != r2 and c1 != c2:
        dist = abs(r1 - r2) + abs(c1 - c2)
        if is_empty(grid, R, C, r1, c2) and clear_h(grid, R, C, r1, c1, c2) and clear_v(grid, R, C, c2, r1, r2):
            return (1, dist)
        if is_empty(grid, R, C, r2, c1) and clear_v(grid, R, C, c1, r1, r2) and clear_h(grid, R, C, r2, c1, c2):
            return (1, dist)

    best = None
    for cc in range(-1, C + 1):
        if cc == c1 or cc == c2:
            continue
        if not is_empty(grid, R, C, r1, cc) or not is_empty(grid, R, C, r2, cc):
            continue
        if clear_h(grid, R, C, r1, c1, cc) and clear_v(grid, R, C, cc, r1, r2) and clear_h(grid, R, C, r2, cc, c2):
            dist = abs(c1 - cc) + abs(r1 - r2) + abs(cc - c2)
            if best is None or dist < best[1]:
                best = (2, dist)
    for rr in range(-1, R + 1):
        if rr == r1 or rr == r2:
            continue
        if not is_empty(grid, R, C, rr, c1) or not is_empty(grid, R, C, rr, c2):
            continue
        if clear_v(grid, R, C, c1, r1, rr) and clear_h(grid, R, C, rr, c1, c2) and clear_v(grid, R, C, c2, rr, r2):
            dist = abs(r1 - rr) + abs(c1 - c2) + abs(rr - r2)
            if best is None or dist < best[1]:
                best = (2, dist)
    return best


def apply_move(grid, r1, c1, r2, c2, shift='none'):
    R, C = len(grid), len(grid[0])
    ng = [row[:] for row in grid]
    ng[r1][c1] = 0
    ng[r2][c2] = 0
    if shift == 'down':
        for c in set((c1, c2)):
            col = [ng[r][c] for r in range(R) if ng[r][c] != 0]
            pad = [0] * (R - len(col)) + col
            for r in range(R):
                ng[r][c] = pad[r]
    elif shift == 'up':
        for c in set((c1, c2)):
            col = [ng[r][c] for r in range(R) if ng[r][c] != 0]
            pad = col + [0] * (R - len(col))
            for r in range(R):
                ng[r][c] = pad[r]
    elif shift == 'left':
        for r in set((r1, r2)):
            row = [v for v in ng[r] if v != 0]
            ng[r] = row + [0] * (C - len(row))
    elif shift == 'right':
        for r in set((r1, r2)):
            row = [v for v in ng[r] if v != 0]
            ng[r] = [0] * (C - len(row)) + row
    return ng


def find_pairs(grid):
    R, C = len(grid), len(grid[0])
    by_id = {}
    for r in range(R):
        for c in range(C):
            v = grid[r][c]
            if v:
                by_id.setdefault(v, []).append((r, c))
    pairs = []
    for cid, cells in by_id.items():
        cnt = len(cells)
        for i in range(cnt):
            r1, c1 = cells[i]
            for j in range(i + 1, cnt):
                r2, c2 = cells[j]
                conn = find_connection(grid, r1, c1, r2, c2)
                if not conn:
                    continue
                turns, dist = conn
                score = (-25 if cnt == 2 else 0) + turns * 8 + dist * 1.15
                pairs.append((score, cid, r1, c1, r2, c2, turns, dist, cnt))
    pairs.sort()
    return pairs


def solve_board(start_grid, shift='none', max_nodes=25000):
    R, C = len(start_grid), len(start_grid[0])
    rem_total = sum(1 for r in range(R) for c in range(C) if start_grid[r][c] != 0)
    visited = set()
    best_path = []
    solved_path = None
    cur_path = []
    nodes = 0

    def state_key(g):
        return tuple(tuple(row) for row in g)

    def dfs(g, rem):
        nonlocal nodes, solved_path, best_path
        if solved_path is not None:
            return True
        if rem == 0:
            solved_path = cur_path[:]
            return True
        nodes += 1
        if nodes > max_nodes:
            return False
        k = state_key(g)
        if k in visited:
            return False
        pairs = find_pairs(g)
        if not pairs:
            if len(cur_path) > len(best_path):
                best_path = cur_path[:]
            visited.add(k)
            return False
        if shift == 'none':
            for p in pairs:
                if p[8] == 2:
                    _, cid, r1, c1, r2, c2, turns, dist, _ = p
                    g[r1][c1] = g[r2][c2] = 0
                    cur_path.append(p)
                    if len(cur_path) > len(best_path):
                        best_path = cur_path[:]
                    ok = dfs(g, rem - 2)
                    cur_path.pop()
                    g[r1][c1] = g[r2][c2] = cid
                    if not ok:
                        visited.add(k)
                    return ok
        for p in pairs[:24]:
            _, cid, r1, c1, r2, c2, turns, dist, _ = p
            cur_path.append(p)
            if len(cur_path) > len(best_path):
                best_path = cur_path[:]
            if shift == 'none':
                g[r1][c1] = g[r2][c2] = 0
                ok = dfs(g, rem - 2)
                g[r1][c1] = g[r2][c2] = cid
            else:
                ok = dfs(apply_move(g, r1, c1, r2, c2, shift), rem - 2)
            cur_path.pop()
            if ok:
                return True
        visited.add(k)
        return False

    work = [row[:] for row in start_grid]
    dfs(work, rem_total)
    return solved_path is not None, solved_path or best_path, nodes


def main():
    ap = argparse.ArgumentParser(description='Pokemon / Pikachu (Onet Connect) Screenshot Detector & Solver')
    ap.add_argument('image', help='Duong dan toi anh chup man choi Pokemon')
    ap.add_argument('--shift', choices=['none', 'down', 'up', 'left', 'right'], default='none', help='Che do don o')
    ap.add_argument('--rows', type=int, default=0, help='Ep so hang (0 = tu dong)')
    ap.add_argument('--cols', type=int, default=0, help='Ep so cot (0 = tu dong)')
    args = ap.parse_args()

    t0 = time.time()
    w, h, rgb = load_image_rgb(args.image)
    R, C, grid, n_types, n_odd = detect_board(rgb, w, h, args.rows, args.cols)
    occ = sum(1 for r in range(R) for c in range(C) if grid[r][c] != 0)
    print(f"Phat hien ban {R}x{C}: {occ} o ({n_types} loai hinh, {n_odd} nhom le) [{(time.time()-t0)*1000:.0f}ms]")

    t1 = time.time()
    solved, moves, nodes = solve_board(grid, shift=args.shift)
    dt = (time.time() - t1) * 1000
    status = "GIAI TRON BAN (KHONG KET)" if solved else "CHUOI DAI NHAT TRUOC KHI CAN SHUFFLE"
    print(f"{status}: {len(moves)}/{occ // 2} cap | nodes={nodes} | {dt:.0f}ms")
    for idx, p in enumerate(moves, 1):
        _, cid, r1, c1, r2, c2, turns, dist, _ = p
        print(f"  {idx:2d}. (H{r1+1}, C{c1+1}) <-> (H{r2+1}, C{c2+1})  [loai #{cid:02d}, {turns} goc]")


if __name__ == '__main__':
    main()
