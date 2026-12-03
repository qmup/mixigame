#!/usr/bin/env python3
"""
unblock_solver.py - Zero-dependency Unblock Matrix (Rush Hour) Optimal Solver from Screenshot

Usage:
    python3 unblock_solver.py path/to/unblock.jpg
    python3 unblock_solver.py path/to/unblock.png --size 6 --mode slide
"""

import argparse
import os
import struct
import subprocess
import sys
import tempfile
import time
from collections import deque


def load_image_rgb(path):
    if not os.path.isfile(path):
        raise FileNotFoundError(f"Không tìm thấy tệp ảnh: {path}")
    try:
        from PIL import Image
        im = Image.open(path).convert("RGB")
        return im.width, im.height, bytearray(im.tobytes())
    except ImportError:
        pass

    with tempfile.NamedTemporaryFile(suffix=".bmp", delete=False) as tmp:
        tmp_path = tmp.name
    try:
        res = subprocess.run(
            ["sips", "-s", "format", "bmp", path, "--out", tmp_path],
            capture_output=True, text=True
        )
        if res.returncode != 0:
            raise RuntimeError(f"Không thể đọc ảnh qua sips: {res.stderr.strip()}")
        with open(tmp_path, "rb") as f:
            data = f.read()
    finally:
        if os.path.exists(tmp_path):
            os.remove(tmp_path)

    offset = struct.unpack_from("<I", data, 10)[0]
    w, h_raw = struct.unpack_from("<ii", data, 18)
    bpp = struct.unpack_from("<H", data, 28)[0]
    top_down = h_raw < 0
    h = abs(h_raw)
    bytes_pp = bpp // 8
    stride = ((w * bytes_pp + 3) // 4) * 4

    rgb = bytearray(w * h * 3)
    for y in range(h):
        by = y if top_down else (h - 1 - y)
        ro = offset + by * stride
        do = y * w * 3
        for x in range(w):
            sp = ro + x * bytes_pp
            dp = do + x * 3
            rgb[dp] = data[sp + 2]
            rgb[dp + 1] = data[sp + 1]
            rgb[dp + 2] = data[sp]
    return w, h, rgb


def rgb_to_hsl(r, g, b):
    rn, gn, bn = r / 255.0, g / 255.0, b / 255.0
    mx, mn = max(rn, gn, bn), min(rn, gn, bn)
    l = (mx + mn) / 2.0
    h = s = 0.0
    if mx != mn:
        d = mx - mn
        s = d / (2.0 - mx - mn) if l > 0.5 else d / (mx + mn)
        if mx == rn: h = ((gn - bn) / d + (6.0 if gn < bn else 0.0)) * 60.0
        elif mx == gn: h = ((bn - rn) / d + 2.0) * 60.0
        else: h = ((rn - gn) / d + 4.0) * 60.0
    return h, s * 100.0, l * 100.0


def color_name_vi(rgb, is_target):
    if is_target:
        return "Đỏ (Mục tiêu)"
    h, s, l = rgb_to_hsl(*rgb)
    if s < 18: return "Trắng" if l > 65 else "Xám"
    if h < 18 or h >= 342: return "Đỏ"
    if h < 42: return "Cam"
    if h < 68: return "Vàng"
    if h < 155: return "Xanh lá"
    if h < 190: return "Xanh ngọc"
    if h < 228: return "Xanh dương"
    if h < 285: return "Tím"
    return "Hồng"


def detect_blocks(w, h, rgb, N=6):
    def px(x, y):
        cx = max(0, min(w - 1, round(x)))
        cy = max(0, min(h - 1, round(y)))
        p = (cy * w + cx) * 3
        return (rgb[p], rgb[p + 1], rgb[p + 2])

    x_bright = [0] * w
    y_bright = [0] * h
    for y in range(h):
        ro = y * w * 3
        for x in range(w):
            p = ro + x * 3
            if max(rgb[p], rgb[p + 1], rgb[p + 2]) > 90:
                x_bright[x] += 1
                y_bright[y] += 1

    bx0 = bx1 = by0 = by1 = -1
    for frac in (0.42, 0.30, 0.22):
        lx = next((x for x in range(w) if x_bright[x] > h * frac), -1)
        rx = next((x for x in range(w - 1, -1, -1) if x_bright[x] > h * frac), -1)
        ty = next((y for y in range(h) if y_bright[y] > w * frac), -1)
        by = next((y for y in range(h - 1, -1, -1) if y_bright[y] > w * frac), -1)
        if lx >= 0 and rx - lx > w * 0.35 and ty >= 0 and by - ty > h * 0.35:
            bw, bh = rx - lx, by - ty
            if max(bw, bh) / min(bw, bh) <= 1.18:
                bx0, bx1, by0, by1 = lx, rx, ty, by
                break

    if bx0 < 0:
        side = min(w, h) * 0.88
        bx0, by0 = round((w - side) / 2), round((h - side) / 2)
        bx1, by1 = round(bx0 + side), round(by0 + side)

    bw, bh = bx1 - bx0, by1 - by0
    gx0, gx1 = bx0 + bw * 0.012, bx1 - bw * 0.012
    gy0, gy1 = by0 + bh * 0.012, by1 - bh * 0.012
    cw, ch = (gx1 - gx0) / N, (gy1 - gy0) / N
    scan_d = max(4, round(min(cw, ch) * 0.16))
    probes = (0.30, 0.40, 0.50, 0.60, 0.70)

    def edge_strength(r, c, side):
        cx0, cy0 = gx0 + c * cw, gy0 + r * ch
        vals = []
        for t in probes:
            cm = 0
            crgb = (0, 0, 0)
            for d in range(scan_d):
                if side == "T": x, y = cx0 + t * cw, cy0 + d
                elif side == "B": x, y = cx0 + t * cw, cy0 + ch - 1 - d
                elif side == "L": x, y = cx0 + d, cy0 + t * ch
                else: x, y = cx0 + cw - 1 - d, cy0 + t * ch
                c_ = px(x, y)
                v = max(c_)
                if v > cm: cm, crgb = v, c_
            vals.append((cm, crgb))
        vals.sort(key=lambda item: item[0])
        return vals[len(vals) // 2]

    def cell_inner(r, c):
        cx0, cy0 = gx0 + c * cw, gy0 + r * ch
        rs = gs = bs = cnt = 0
        for fy in (0.28, 0.42, 0.58, 0.72):
            for fx in (0.28, 0.42, 0.58, 0.72):
                r_, g_, b_ = px(cx0 + fx * cw, cy0 + fy * ch)
                rs += r_; gs += g_; bs += b_; cnt += 1
        return (rs / cnt, gs / cnt, bs / cnt)

    cell_edges = [[None] * N for _ in range(N)]
    cell_in = [[None] * N for _ in range(N)]
    all_vals = []
    for r in range(N):
        for c in range(N):
            e = {s: edge_strength(r, c, s) for s in ("T", "R", "B", "L")}
            cell_edges[r][c] = e
            cell_in[r][c] = cell_inner(r, c)
            all_vals.extend(e[s][0] for s in ("T", "R", "B", "L"))

    all_vals.sort()
    wall_thresh = 105.0
    best_gap = 0.0
    for i in range(1, len(all_vals)):
        lo, hi = all_vals[i - 1], all_vals[i]
        if lo >= 50 and hi <= 220 and hi - lo > best_gap:
            best_gap = hi - lo
            wall_thresh = (lo + hi) / 2.0
    wall_thresh = max(85.0, min(145.0, wall_thresh))

    is_target = [[False] * N for _ in range(N)]
    is_occ = [[False] * N for _ in range(N)]
    for r in range(N):
        for c in range(N):
            ir, _, ib = cell_in[r][c]
            t_like = (ir > 155 and ir - ib > 65)
            is_target[r][c] = t_like
            wc = sum(1 for s in ("T", "R", "B", "L") if cell_edges[r][c][s][0] > wall_thresh)
            is_occ[r][c] = t_like or wc >= 2

    vis = [[False] * N for _ in range(N)]
    raw_blocks = []
    for r in range(N):
        for c in range(N):
            if not is_occ[r][c] or vis[r][c]: continue
            q = deque([(r, c)])
            vis[r][c] = True
            cells = []
            while q:
                cr, cc = q.popleft()
                cells.append((cr, cc))
                tA = is_target[cr][cc]
                for dr, dc, sA, sB in ((0,1,"R","L"),(0,-1,"L","R"),(1,0,"B","T"),(-1,0,"T","B")):
                    nr, nc = cr + dr, cc + dc
                    if not (0 <= nr < N and 0 <= nc < N) or not is_occ[nr][nc] or vis[nr][nc]: continue
                    tB = is_target[nr][nc]
                    if tA != tB: continue
                    conn = (tA and tB) or (
                        cell_edges[cr][cc][sA][0] <= wall_thresh and cell_edges[nr][nc][sB][0] <= wall_thresh
                    )
                    if conn:
                        vis[nr][nc] = True
                        q.append((nr, nc))

            min_r, max_r = min(p[0] for p in cells), max(p[0] for p in cells)
            min_c, max_c = min(p[1] for p in cells), max(p[1] for p in cells)
            span_r, span_c = max_r - min_r + 1, max_c - min_c + 1
            orient = "H" if span_c >= span_r else "V"
            length = span_c if orient == "H" else span_r
            tgt = is_target[r][c]
            if tgt:
                brgb = (255, 75, 92)
            else:
                samps = [cell_edges[cr][cc][s][1] for cr, cc in cells for s in ("T","R","B","L") if cell_edges[cr][cc][s][0] > wall_thresh]
                brgb = tuple(round(sum(x[k] for x in samps) / len(samps)) for k in range(3)) if samps else (56, 189, 248)
            raw_blocks.append({
                "is_target": tgt, "orient": orient, "r": min_r, "c": min_c,
                "length": length, "color": color_name_vi(brgb, tgt)
            })

    raw_blocks.sort(key=lambda b: (0 if b["is_target"] else 1, b["r"], b["c"]))
    for idx, b in enumerate(raw_blocks):
        b["id"] = idx
        b["label"] = "T" if b["is_target"] else str(idx)
    return raw_blocks


def solve_bfs(blocks, N=6, mode="slide"):
    t0 = time.time()
    target_idx = next((i for i, b in enumerate(blocks) if b["is_target"]), -1)
    if target_idx == -1:
        raise ValueError("Không phát hiện được khối mục tiêu màu đỏ/cam.")

    goal_pos = N - blocks[target_idx]["length"]
    ori_h = [b["orient"] == "H" for b in blocks]
    fixed = [b["r"] if b["orient"] == "H" else b["c"] for b in blocks]
    lens = [b["length"] for b in blocks]
    start = tuple(b["c"] if b["orient"] == "H" else b["r"] for b in blocks)

    if start[target_idx] == goal_pos:
        return [], 1, 0

    q = deque([(start, [])])
    vis = {start}
    K = len(blocks)

    while q:
        pos, path = q.popleft()
        grid = [[-1] * N for _ in range(N)]
        for i in range(K):
            p, f, ln = pos[i], fixed[i], lens[i]
            if ori_h[i]:
                for k in range(ln): grid[f][p + k] = i
            else:
                for k in range(ln): grid[p + k][f] = i

        for i in range(K):
            p, f, ln, is_h = pos[i], fixed[i], lens[i], ori_h[i]
            # Backward
            for step in range(1, p + 1):
                if (grid[f][p - step] if is_h else grid[p - step][f]) != -1: break
                nxt = pos[:i] + (p - step,) + pos[i + 1:]
                if nxt not in vis:
                    vis.add(nxt)
                    npath = path + [(i, -step)]
                    if i == target_idx and nxt[i] == goal_pos:
                        return npath, len(vis), round((time.time() - t0) * 1000)
                    q.append((nxt, npath))
                if mode == "step": break
            # Forward
            for step in range(1, N - (p + ln) + 1):
                if (grid[f][p + ln - 1 + step] if is_h else grid[p + ln - 1 + step][f]) != -1: break
                nxt = pos[:i] + (p + step,) + pos[i + 1:]
                if nxt not in vis:
                    vis.add(nxt)
                    npath = path + [(i, step)]
                    if i == target_idx and nxt[i] == goal_pos:
                        return npath, len(vis), round((time.time() - t0) * 1000)
                    q.append((nxt, npath))
                if mode == "step": break

    return None, len(vis), round((time.time() - t0) * 1000)


def main():
    parser = argparse.ArgumentParser(description="Giải tối ưu ngắn nhất trò chơi Unblock Matrix từ ảnh.")
    parser.add_argument("image", help="Đường dẫn tới ảnh bàn chơi (PNG, JPG, WebP...)")
    parser.add_argument("--size", type=int, default=6, help="Kích thước ma trận NxN (mặc định: 6)")
    parser.add_argument("--mode", choices=["slide", "step"], default="slide", help="slide: 1 lần trượt = 1 bước (mặc định); step: 1 ô = 1 bước")
    args = parser.parse_args()

    w, h, rgb = load_image_rgb(args.image)
    blocks = detect_blocks(w, h, rgb, N=args.size)
    print(f"Phát hiện: {len(blocks)} khối trên lưới {args.size}x{args.size}")

    grid = [["." for _ in range(args.size)] for _ in range(args.size)]
    for b in blocks:
        for k in range(b["length"]):
            r = b["r"] if b["orient"] == "H" else b["r"] + k
            c = b["c"] + k if b["orient"] == "H" else b["c"]
            grid[r][c] = b["label"]
    for r in range(args.size):
        print("  " + " ".join(f"{cell:>2s}" for cell in grid[r]))

    print("\nDanh sách khối:")
    for b in blocks:
        ori_vi = "Ngang" if b["orient"] == "H" else "Dọc"
        print(f"  Khối {b['label']:>2s}: {ori_vi:5s} dài {b['length']} tại ({b['r']+1},{b['c']+1}) — {b['color']}")

    moves, visited, ms = solve_bfs(blocks, N=args.size, mode=args.mode)
    if moves is None:
        print(f"\nKhông thể giải bàn chơi này (đã duyệt {visited} trạng thái).")
        sys.exit(1)

    unit = "bước" if args.mode == "slide" else "ô"
    print(f"\nTìm thấy lời giải ngắn nhất: {len(moves)} {unit} (BFS duyệt {visited} trạng thái trong {ms}ms):")
    for idx, (bi, delta) in enumerate(moves, 1):
        b = blocks[bi]
        if b["orient"] == "H":
            dstr, arr = ("Phải", "->") if delta > 0 else ("Trái", "<-")
        else:
            dstr, arr = ("Xuống", "v") if delta > 0 else ("Lên", "^")
        print(f"  {idx:2d}. Khối {b['label']:>2s} ({b['color']}) {arr} {dstr} {abs(delta)} ô")


if __name__ == "__main__":
    main()
