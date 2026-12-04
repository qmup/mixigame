#!/usr/bin/env python3
"""
line98_solver.py - Zero-dependency Line 98 (Color Lines) Optimal Move Recommender from Screenshot

Usage:
    python3 line98_solver.py path/to/line98.jpg
"""

import argparse
import math
import os
import struct
import subprocess
import sys
import tempfile
import time
from collections import deque

COLOR_NAMES = {
    "R": "Đỏ",
    "O": "Cam",
    "Y": "Vàng",
    "G": "Xanh lá",
    "C": "Xanh ngọc",
    "B": "Xanh dương",
    "P": "Tím",
    "K": "Hồng",
    "W": "Trắng",
}

DIRS = ((0, 1), (1, 0), (1, 1), (1, -1))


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


def classify_color(rgb):
    r, g, b = rgb
    mx, mn = max(r, g, b), min(r, g, b)
    if mn >= 122 and (mx - mn) < 46:
        return "W"
    h, _, _ = rgb_to_hsl(r, g, b)
    if h < 14 or h >= 340: return "R"
    if h < 38: return "O"
    if h < 68: return "Y"
    if h < 165: return "G"
    if h < 200: return "C"
    if h < 248: return "B"
    if h < 305: return "P"
    return "K"


def median_int(vals):
    s = sorted(vals)
    return s[len(s) // 2]


def detect_line98(w, h, rgb, N=9):
    def px(x, y):
        cx = max(0, min(w - 1, round(x)))
        cy = max(0, min(h - 1, round(y)))
        p = (cy * w + cx) * 3
        return (rgb[p], rgb[p + 1], rgb[p + 2])

    x_line = [0] * w
    y_line = [0] * h
    for y in range(0, h, 2):
        ro = y * w * 3
        for x in range(w):
            p = ro + x * 3
            r, g, b = rgb[p], rgb[p + 1], rgb[p + 2]
            if b > 88 and g > 50 and (b - r) > 20:
                x_line[x] += 2
    for y in range(h):
        ro = y * w * 3
        for x in range(0, w, 2):
            p = ro + x * 3
            r, g, b = rgb[p], rgb[p + 1], rgb[p + 2]
            if b > 88 and g > 50 and (b - r) > 20:
                y_line[y] += 2

    def runs(arr, thr):
        out = []
        for i, v in enumerate(arr):
            if v <= thr: continue
            if out and i <= out[-1][1] + 6: out[-1][1] = i
            else: out.append([i, i])
        return [(a + b) / 2.0 for a, b in out]

    min_dim = min(w, h)
    xs = runs(x_line, min_dim * 0.36)
    ys = runs(y_line, min_dim * 0.36)
    lefts = [x for x in xs if x < w * 0.55] or [w * 0.01]
    rights = [x for x in xs if x > w * 0.45] or [w * 0.99]
    tops = [y for y in ys if y < h * 0.55] or [h * 0.01]
    bots = [y for y in ys if y > h * 0.45] or [h * 0.99]

    def checker_score(x0, y0, x1, y1):
        cw, ch = (x1 - x0) / N, (y1 - y0) / N
        even_l, odd_l = [], []
        for r in range(N):
            for c in range(N):
                for fx, fy in ((0.14, 0.14), (0.86, 0.86)):
                    pr, pg, pb = px(x0 + (c + fx) * cw, y0 + (r + fy) * ch)
                    l = (pr + pg + pb) / 3.0
                    if l < 80:
                        (even_l if (r + c) % 2 == 0 else odd_l).append(l)
        if len(even_l) < 10 or len(odd_l) < 10: return 0.0
        me = sum(even_l) / len(even_l)
        mo = sum(odd_l) / len(odd_l)
        ve = sum(abs(v - me) for v in even_l) / len(even_l)
        vo = sum(abs(v - mo) for v in odd_l) / len(odd_l)
        return abs(me - mo) - 1.5 * (ve + vo)

    best, best_sc = None, -1e9
    min_side = min_dim * 0.38
    for x0 in lefts:
        for x1 in rights:
            bw = x1 - x0
            if bw < min_side: continue
            for y0 in tops:
                for y1 in bots:
                    bh = y1 - y0
                    if bh < min_side: continue
                    sq_err = abs(bw - bh) / max(bw, bh)
                    if sq_err > 0.045: continue
                    sc = checker_score(x0, y0, x1, y1) * 5.0 - sq_err * 80.0 + (bw / min_dim) * 25.0
                    if sc > best_sc:
                        best_sc = sc
                        best = (x0, y0, x1, y1)

    if best is None:
        side = min(w, h) * 0.92
        best = ((w - side) / 2, (h - side) / 2, (w + side) / 2, (h + side) / 2)

    x0, y0, x1, y1 = best
    cw, ch = (x1 - x0) / N, (y1 - y0) / N

    bg_samples = [px(x0 + (c + 0.14) * cw, y0 + (r + 0.14) * ch) for r in range(N) for c in range(N)]
    bg_samples = [p for p in bg_samples if max(p) < 95]
    bg_med = tuple(median_int([p[k] for p in bg_samples]) for k in range(3)) if bg_samples else (18, 42, 68)

    def is_vivid(p):
        r, g, b = p
        mx, mn = max(r, g, b), min(r, g, b)
        if mx < 115 or (mx - mn) < 46: return False
        return math.sqrt((r - bg_med[0])**2 + (g - bg_med[1])**2 + (b - bg_med[2])**2) >= 66

    def is_white(p):
        r, g, b = p
        mx, mn = max(r, g, b), min(r, g, b)
        if mn < 122 or mx < 145 or (mx - mn) >= 46: return False
        return math.sqrt((r - bg_med[0])**2 + (g - bg_med[1])**2 + (b - bg_med[2])**2) >= 140

    big = [[None] * N for _ in range(N)]
    small = [[None] * N for _ in range(N)]
    rad = min(cw, ch)
    step = max(2, round(rad * 0.035))
    lim = round(rad * 0.35)

    for r in range(N):
        for c in range(N):
            cx, cy = x0 + (c + 0.5) * cw, y0 + (r + 0.5) * ch
            in_v, out_v = [], []
            in_w = out_w = in_t = out_t = 0
            oq_c = [0, 0, 0, 0]
            oq_w = [0, 0, 0, 0]
            oq_t = [0, 0, 0, 0]
            iq_w = [0, 0, 0, 0]
            iq_t = [0, 0, 0, 0]
            for dy in range(-lim, lim + 1, step):
                for dx in range(-lim, lim + 1, step):
                    d = math.hypot(dx, dy) / rad
                    q = (1 if dx >= 0 else 0) + (2 if dy >= 0 else 0)
                    if d <= 0.14:
                        in_t += 1; iq_t[q] += 1
                        p = px(cx + dx, cy + dy)
                        if is_vivid(p): in_v.append(p)
                        elif is_white(p): in_w += 1; iq_w[q] += 1
                    elif 0.24 <= d <= 0.34:
                        out_t += 1; oq_t[q] += 1
                        p = px(cx + dx, cy + dy)
                        if is_vivid(p): out_v.append(p); oq_c[q] += 1
                        elif is_white(p): out_w += 1; oq_w[q] += 1
            in_r = len(in_v) / in_t if in_t else 0.0
            in_wr = in_w / in_t if in_t else 0.0
            out_r = len(out_v) / out_t if out_t else 0.0
            out_wr = out_w / out_t if out_t else 0.0
            out_any = out_r + out_wr
            oc_q = sum(1 for q in range(4) if oq_t[q] and oq_c[q] / oq_t[q] >= 0.35)
            ow_q = sum(1 for q in range(4) if oq_t[q] and oq_w[q] / oq_t[q] >= 0.35)
            iw_q = sum(1 for q in range(4) if iq_t[q] and iq_w[q] / iq_t[q] >= 0.35)
            cpx = px(cx, cy)
            c_bright = min(cpx[0], cpx[1], cpx[2]) >= 100

            if out_r >= 0.50 and oc_q >= 3:
                big[r][c] = classify_color(tuple(median_int([p[k] for p in out_v]) for k in range(3)))
            elif out_wr >= 0.50 and out_r < 0.25 and ow_q >= 3 and in_wr >= 0.50 and c_bright:
                big[r][c] = "W"
            elif in_r >= 0.36 and out_any < 0.28:
                small[r][c] = classify_color(tuple(median_int([p[k] for p in in_v]) for k in range(3)))
            elif in_wr >= 0.48 and in_r < 0.18 and out_any < 0.22 and iw_q == 4 and c_bright:
                small[r][c] = "W"
    return big, small


def get_windows(N=9):
    wins = []
    for r in range(N):
        for c in range(N):
            for dr, dc in DIRS:
                if 0 <= r + 4 * dr < N and 0 <= c + 4 * dc < N:
                    cells = tuple((r + k * dr) * N + (c + k * dc) for k in range(5))
                    eb = sum(1.0 if min(i//N, N-1-i//N, i%N, N-1-i%N) == 0 else (0.5 if min(i//N, N-1-i//N, i%N, N-1-i%N) == 1 else 0.0) for i in cells) / 5.0
                    wins.append((cells, eb))
    return wins


def find_clears(flat, N, origin, col):
    if not col: return []
    r0, c0 = divmod(origin, N)
    res = set()
    for dr, dc in DIRS:
        line = [origin]
        for s in (-1, 1):
            r, c = r0 + s * dr, c0 + s * dc
            while 0 <= r < N and 0 <= c < N and flat[r * N + c] == col:
                line.append(r * N + c)
                r += s * dr; c += s * dc
        if len(line) >= 5:
            res.update(line)
    return list(res)


def empty_comps(flat, N):
    comp = [-1] * (N * N)
    sizes = []
    cid = 0
    for i in range(N * N):
        if flat[i] is not None or comp[i] != -1: continue
        q = deque([i]); comp[i] = cid; sz = 0
        while q:
            cur = q.popleft(); sz += 1
            r, c = divmod(cur, N)
            for ni in ((cur-N if r>0 else -1), (cur+N if r+1<N else -1), (cur-1 if c>0 else -1), (cur+1 if c+1<N else -1)):
                if ni >= 0 and flat[ni] is None and comp[ni] == -1:
                    comp[ni] = cid; q.append(ni)
        sizes.append(sz); cid += 1
    return comp, sizes, sum(sizes)


def adj_comps(comp, N, idx):
    r, c = divmod(idx, N)
    out = []
    if r > 0 and comp[idx - N] != -1: out.append(comp[idx - N])
    if r + 1 < N and comp[idx + N] != -1: out.append(comp[idx + N])
    if c > 0 and comp[idx - 1] != -1: out.append(comp[idx - 1])
    if c + 1 < N and comp[idx + 1] != -1: out.append(comp[idx + 1])
    return out


def eval_board(flat, N, wins):
    comp, sizes, empty_tot = empty_comps(flat, N)
    if empty_tot == 0:
        return -100000.0, None, False
    col_cnt = {}
    mobile = total = 0
    for i, col in enumerate(flat):
        if not col: continue
        total += 1
        col_cnt[col] = col_cnt.get(col, 0) + 1
        if adj_comps(comp, N, i): mobile += 1

    score = 0.0
    seen_four = set()
    guaranteed = False
    best_line = None

    for cells, eb in wins:
        col = None; blocked = False; cnt = adj = 0; last_c = False; empty_idx = -1
        for idx in cells:
            v = flat[idx]
            if v is not None:
                if col is None: col = v
                elif v != col: blocked = True; break
                cnt += 1
                if last_c: adj += 1
                last_c = True
            else:
                empty_idx = idx; last_c = False
        if blocked or col is None: continue
        if best_line is None or (cnt, adj) > (best_line[1], best_line[2]):
            best_line = (col, cnt, adj)
        if cnt == 4:
            tc = comp[empty_idx]
            can_now = False
            if tc != -1 and col_cnt.get(col, 0) >= 5:
                for i, v in enumerate(flat):
                    if v == col and i not in cells and tc in adj_comps(comp, N, i):
                        can_now = True; break
            fresh = empty_idx not in seen_four
            seen_four.add(empty_idx)
            if can_now:
                guaranteed = True
                score += 460.0 if fresh else 90.0
            else:
                score += (195.0 if fresh else 45.0) + adj * 10.0 + eb * 8.0
        elif cnt == 3:
            ex = max(0, col_cnt.get(col, 0) - 3)
            score += 46.0 + adj * 14.0 + (26.0 if ex >= 2 else (11.0 if ex == 1 else 0.0)) + eb * 6.0
        elif cnt == 2:
            score += 9.5 + adj * 4.5 + eb * 2.5
        elif cnt == 1:
            score += 1.0 + eb * 0.4

    max_c = max(sizes) if sizes else 0
    cf = 2.2 if total > 30 else (1.4 if total > 16 else 0.8)
    score += empty_tot * 8.5 - (1.0 - max_c / empty_tot) * 55.0 * cf
    if len(sizes) > 1: score -= (len(sizes) - 1) * 14.0 * cf
    score += mobile * 2.8 * cf
    return score, best_line, guaranteed


def gen_moves(flat, N):
    comp, _, _ = empty_comps(flat, N)
    ccells = {}
    for i, v in enumerate(flat):
        if v is None: ccells.setdefault(comp[i], []).append(i)
    moves = []
    for src, v in enumerate(flat):
        if v is None: continue
        for cid in set(adj_comps(comp, N, src)):
            for dst in ccells[cid]:
                moves.append((src, dst))
    return moves


def find_best_moves(big_grid, small_grid, top_k=5):
    t0 = time.time()
    N = len(big_grid)
    wins = get_windows(N)
    fb = [big_grid[r][c] for r in range(N) for c in range(N)]
    fs = [small_grid[r][c] for r in range(N) for c in range(N)]
    legal = gen_moves(fb, N)
    if not legal:
        return [], 0, 0

    cands = []
    for src, dst in legal:
        col = fb[src]
        nxt = fb[:]
        nxt[src] = None; nxt[dst] = col
        cl_now = find_clears(nxt, N, dst, col)
        displaced = None
        auto_cl = 0
        if len(cl_now) >= 5:
            for i in cl_now: nxt[i] = None
        else:
            grown = []
            for i, sc in enumerate(fs):
                if not sc: continue
                if i == dst: displaced = sc
                elif nxt[i] is None: nxt[i] = sc; grown.append(i)
            aset = set()
            for gi in grown: aset.update(find_clears(nxt, N, gi, nxt[gi]))
            auto_cl = len(aset)
            for i in aset: nxt[i] = None
        ev_sc, bl, guar = eval_board(nxt, N, wins)
        tot = ev_sc
        if len(cl_now) >= 5: tot += 1600.0 + (len(cl_now) - 5) * 450.0
        elif auto_cl >= 5: tot += 1250.0 + (auto_cl - 5) * 400.0
        if displaced:
            tot -= 8.5
            tot -= 95.0 if displaced == col else (12.0 if nxt.count(None) < 24 else 4.0)
        cands.append({
            "src": src, "dst": dst, "col": col, "nxt": nxt,
            "cl_now": len(cl_now), "auto_cl": auto_cl, "displaced": displaced,
            "score1": tot, "bl": bl, "guar": guar
        })

    cands.sort(key=lambda x: x["score1"], reverse=True)
    short = cands[:24] + [c for c in cands[24:] if c["displaced"] and c["displaced"] != c["col"]][:8]

    for c in short:
        if c["cl_now"] >= 5:
            c["final"] = c["score1"] + 750.0; continue
        if c["auto_cl"] >= 5:
            c["final"] = c["score1"] + 450.0; continue
        nl = gen_moves(c["nxt"], N)
        if not nl:
            c["final"] = c["score1"] - 50000.0; continue
        best2 = -1e9
        for s2, d2 in nl:
            col2 = c["nxt"][s2]
            tmp = c["nxt"][:]
            tmp[s2] = None; tmp[d2] = col2
            cl2 = find_clears(tmp, N, d2, col2)
            if len(cl2) >= 5:
                for i in cl2: tmp[i] = None
                sc2 = 1500.0 + (len(cl2) - 5) * 400.0 + eval_board(tmp, N, wins)[0]
            else:
                sc2 = eval_board(tmp, N, wins)[0]
            if sc2 > best2: best2 = sc2
        c["final"] = c["score1"] * 0.65 + best2 * 0.35

    short.sort(key=lambda x: x["final"], reverse=True)
    return short[:top_k], len(legal), round((time.time() - t0) * 1000)


def main():
    parser = argparse.ArgumentParser(description="Gợi ý nước đi tối ưu nhất cho Line 98 từ ảnh chụp màn hình.")
    parser.add_argument("image", help="Đường dẫn tới ảnh bàn cờ Line 98")
    parser.add_argument("--top", type=int, default=5, help="Số nước đi gợi ý hàng đầu (mặc định: 5)")
    args = parser.parse_args()

    w, h, rgb = load_image_rgb(args.image)
    big, small = detect_line98(w, h, rgb, N=9)
    n_big = sum(1 for r in big for v in r if v)
    n_small = sum(1 for r in small for v in r if v)
    print(f"Phát hiện bàn cờ 9x9: {n_big} bóng lớn (chữ HOA), {n_small} bóng nhỏ sắp mọc (chữ thường):")
    for r in range(9):
        row = " ".join(big[r][c] if big[r][c] else (small[r][c].lower() if small[r][c] else ".") for c in range(9))
        print(f"  H{r+1}: {row}")

    moves, legal_cnt, ms = find_best_moves(big, small, top_k=args.top)
    if not moves:
        print("\nKhông còn nước đi hợp lệ!")
        sys.exit(1)

    print(f"\nTop {len(moves)} nước đi tối ưu (đã xét {legal_cnt} nước + lookahead 2 lượt trong {ms}ms):")
    for idx, m in enumerate(moves, 1):
        sr, sc = divmod(m["src"], 9)
        dr, dc = divmod(m["dst"], 9)
        cname = COLOR_NAMES.get(m["col"], m["col"])
        extra = ""
        if m["cl_now"] >= 5: extra = f" [ĂN NGAY {m['cl_now']} BÓNG!]"
        elif m["auto_cl"] >= 5: extra = f" [BÓNG NHỎ MỌC ĂN NGAY {m['auto_cl']} BÓNG!]"
        elif m["displaced"] and m["displaced"] != m["col"]:
            extra = f" [Đẩy bóng nhỏ {COLOR_NAMES.get(m['displaced'], m['displaced'])} khỏi ({dr+1},{dc+1})]"
        print(f"  #{idx}: {cname:10s} ({sr+1},{sc+1}) -> ({dr+1},{dc+1})  | điểm AI={round(m['final'])}{extra}")


if __name__ == "__main__":
    main()
