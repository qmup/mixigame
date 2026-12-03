#!/usr/bin/env python3
"""
solver.py - Zero-dependency Water Sort Puzzle Solver from Screenshot (macOS / Python 3)

Usage:
    python3 solver.py path/to/screenshot.jpg
    python3 solver.py path/to/screenshot.png --capacity 4 --goal full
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


# --- Image Loading (PIL if installed, otherwise macOS built-in `sips` -> BMP) ---

def load_image_rgb(path):
    """Return (width, height, bytearray_rgb) with 3 bytes per pixel (R, G, B)."""
    if not os.path.isfile(path):
        raise FileNotFoundError(f"Không tìm thấy tệp ảnh: {path}")

    try:
        from PIL import Image
        im = Image.open(path).convert("RGB")
        return im.width, im.height, bytearray(im.tobytes())
    except ImportError:
        pass

    # Fallback: use macOS built-in `sips` to convert any image format to 24-bit BMP
    with tempfile.NamedTemporaryFile(suffix=".bmp", delete=False) as tmp:
        tmp_path = tmp.name
    try:
        res = subprocess.run(
            ["sips", "-s", "format", "bmp", path, "--out", tmp_path],
            capture_output=True,
            text=True,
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
        row_off = offset + by * stride
        dst_off = y * w * 3
        for x in range(w):
            sp = row_off + x * bytes_pp
            dp = dst_off + x * 3
            rgb[dp] = data[sp + 2]
            rgb[dp + 1] = data[sp + 1]
            rgb[dp + 2] = data[sp]
    return w, h, rgb


# --- Color Space Utilities ---

def rgb_dist(a, b):
    return math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2)


def rgb_to_lab(r, g, b):
    def lin(c):
        c /= 255.0
        return ((c + 0.055) / 1.055) ** 2.4 if c > 0.04045 else c / 12.92

    sr, sg, sb = lin(r), lin(g), lin(b)
    x = (sr * 0.4124564 + sg * 0.3575761 + sb * 0.1804375) / 0.95047
    y = (sr * 0.2126729 + sg * 0.7151522 + sb * 0.0721750) / 1.00000
    z = (sr * 0.0193339 + sg * 0.1191920 + sb * 0.9503041) / 1.08883

    def f(t):
        return t ** (1.0 / 3.0) if t > 0.008856 else 7.787 * t + 16.0 / 116.0

    fx, fy, fz = f(x), f(y), f(z)
    return (116.0 * fy - 16.0, 500.0 * (fx - fy), 200.0 * (fy - fz))


def lab_dist(a, b):
    return math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2)


def rgb_to_hsl(r, g, b):
    rn, gn, bn = r / 255.0, g / 255.0, b / 255.0
    mx, mn = max(rn, gn, bn), min(rn, gn, bn)
    l = (mx + mn) / 2.0
    h = s = 0.0
    if mx != mn:
        d = mx - mn
        s = d / (2.0 - mx - mn) if l > 0.5 else d / (mx + mn)
        if mx == rn:
            h = ((gn - bn) / d + (6.0 if gn < bn else 0.0)) * 60.0
        elif mx == gn:
            h = ((bn - rn) / d + 2.0) * 60.0
        else:
            h = ((rn - gn) / d + 4.0) * 60.0
    return h, s * 100.0, l * 100.0


def suggest_color_name(rgb):
    r, g, b = rgb
    h, s, l = rgb_to_hsl(r, g, b)
    spread = max(r, g, b) - min(r, g, b)
    if (l >= 74 and s <= 38) or (min(r, g, b) >= 180 and spread <= 40):
        return "Trắng"
    if l <= 14:
        return "Đen"
    if s < 16:
        return "Xám nhạt" if l > 58 else "Xám"
    if h < 13 or h >= 345:
        if l > 68:
            return "Hồng nhạt"
        return "Đỏ đậm" if l < 32 else "Đỏ"
    if h < 42:
        return "Nâu" if l < 30 else "Cam"
    if h < 68:
        return "Vàng"
    if h < 112:
        return "Xanh nõn chuối"
    if h < 165:
        return "Xanh rêu" if l < 24 else "Xanh lá đậm"
    if h < 200:
        return "Xanh ngọc"
    if h < 250:
        return "Xanh navy" if l < 32 else "Xanh dương"
    if h < 295:
        return "Tím"
    return "Hồng"


def median_int(vals):
    if not vals:
        return 0
    s = sorted(vals)
    m = len(s) // 2
    return s[m] if len(s) % 2 else (s[m - 1] + s[m]) // 2


# --- 2D Quadratic Background Model & Tube Detection ---

def solve_linear(A, b):
    n = len(b)
    M = [A[i][:] + [b[i]] for i in range(n)]
    for col in range(n):
        pivot = max(range(col, n), key=lambda r: abs(M[r][col]))
        if abs(M[pivot][col]) < 1e-10:
            return None
        M[col], M[pivot] = M[pivot], M[col]
        div = M[col][col]
        for j in range(col, n + 1):
            M[col][j] /= div
        for r in range(n):
            if r == col:
                continue
            fac = M[r][col]
            for j in range(col, n + 1):
                M[r][j] -= fac * M[col][j]
    return [M[i][n] for i in range(n)]


def fit_quadratic_bg(samples, w, h):
    K = 5
    AtA = [[0.0] * K for _ in range(K)]
    AtR = [0.0] * K
    AtG = [0.0] * K
    AtB = [0.0] * K
    wm1 = max(1, w - 1)
    hm1 = max(1, h - 1)
    for x, y, r, g, b in samples:
        u = 2.0 * x / wm1 - 1.0
        v = 2.0 * y / hm1 - 1.0
        phi = (1.0, u, v, u * u, v * v)
        for i in range(K):
            pi = phi[i]
            AtR[i] += pi * r
            AtG[i] += pi * g
            AtB[i] += pi * b
            for j in range(i, K):
                AtA[i][j] += pi * phi[j]
    for i in range(K):
        AtA[i][i] += 1e-4
        for j in range(i):
            AtA[i][j] = AtA[j][i]
    cR = solve_linear(AtA, AtR)
    cG = solve_linear(AtA, AtG)
    cB = solve_linear(AtA, AtB)
    if not (cR and cG and cB):
        return None
    return (cR, cG, cB)


def eval_quadratic_bg(model, x, y, w, h):
    u = 2.0 * x / max(1, w - 1) - 1.0
    v = 2.0 * y / max(1, h - 1) - 1.0
    u2, v2 = u * u, v * v
    cR, cG, cB = model
    r = max(0.0, min(255.0, cR[0] + cR[1] * u + cR[2] * v + cR[3] * u2 + cR[4] * v2))
    g = max(0.0, min(255.0, cG[0] + cG[1] * u + cG[2] * v + cG[3] * u2 + cG[4] * v2))
    b = max(0.0, min(255.0, cB[0] + cB[1] * u + cB[2] * v + cB[3] * u2 + cB[4] * v2))
    return (r, g, b)


def detect_board_from_image(path, capacity=4):
    orig_w, orig_h, orig_rgb = load_image_rgb(path)

    def get_orig(x, y):
        p = (y * orig_w + x) * 3
        return (orig_rgb[p], orig_rgb[p + 1], orig_rgb[p + 2])

    # Downsample to max dim ~400 for fast connected components
    scale = min(1.0, 400.0 / max(orig_w, orig_h))
    w = max(1, round(orig_w * scale))
    h = max(1, round(orig_h * scale))
    ds = [None] * (w * h)
    for y in range(h):
        oy = min(orig_h - 1, int(y / scale))
        for x in range(w):
            ox = min(orig_w - 1, int(x / scale))
            ds[y * w + x] = get_orig(ox, oy)

    # Estimate smooth 2D quadratic background
    step_x = max(1, w // 64)
    step_y = max(1, h // 64)
    grid = []
    bins = {}
    for y in range(0, h, step_y):
        for x in range(0, w, step_x):
            r, g, b = ds[y * w + x]
            grid.append((x, y, r, g, b))
            key = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5)
            if key in bins:
                c, sr, sg, sb = bins[key]
                bins[key] = (c + 1, sr + r, sg + g, sb + b)
            else:
                bins[key] = (1, r, g, b)
    best_bin = max(bins.values(), key=lambda t: t[0])
    global_bg = (best_bin[1] // best_bin[0], best_bin[2] // best_bin[0], best_bin[3] // best_bin[0])

    inliers = [p for p in grid if rgb_dist(p[2:], global_bg) < 42]
    model = fit_quadratic_bg(inliers, w, h) if len(inliers) >= 20 else None
    if model:
        for it in range(3):
            th = 22 if it == 0 else 14
            refined = [p for p in grid if rgb_dist(p[2:], eval_quadratic_bg(model, p[0], p[1], w, h)) < th]
            if len(refined) < 20:
                break
            nxt = fit_quadratic_bg(refined, w, h)
            if not nxt:
                break
            model = nxt

    bg_noise = 6.0
    if model:
        resids = [rgb_dist(p[2:], eval_quadratic_bg(model, p[0], p[1], w, h)) for p in grid]
        resids = sorted(d for d in resids if d < 22)
        if len(resids) > 10:
            bg_noise = resids[int(len(resids) * 0.92)]

    bg_diff = [0.0] * (w * h)
    for y in range(h):
        for x in range(w):
            bg = eval_quadratic_bg(model, x, y, w, h) if model else global_bg
            bg_diff[y * w + x] = rgb_dist(ds[y * w + x], bg)

    base_t = max(16, min(34, round(bg_noise * 2.8 + 8)))
    best_boxes = []
    best_meta_score = -1.0

    for thresh in (base_t, max(12, base_t - 7), base_t + 10):
        mask = [1 if d > thresh else 0 for d in bg_diff]

        # Vertical closing radius 2
        closed = [0] * (w * h)
        for y in range(h):
            y0, y1 = max(0, y - 2), min(h - 1, y + 2)
            for x in range(w):
                for ny in range(y0, y1 + 1):
                    if mask[ny * w + x]:
                        closed[y * w + x] = 1
                        break
        mask2 = [0] * (w * h)
        for y in range(h):
            y0, y1 = max(0, y - 2), min(h - 1, y + 2)
            for x in range(w):
                ok = 1
                for ny in range(y0, y1 + 1):
                    if not closed[ny * w + x]:
                        ok = 0
                        break
                mask2[y * w + x] = ok

        visited = bytearray(w * h)
        comps = []
        for y in range(h):
            for x in range(w):
                idx = y * w + x
                if not mask2[idx] or visited[idx]:
                    continue
                q = deque([idx])
                visited[idx] = 1
                min_x = max_x = x
                min_y = max_y = y
                area = 0
                while q:
                    cur = q.popleft()
                    cy, cx = divmod(cur, w)
                    area += 1
                    if cx < min_x: min_x = cx
                    if cx > max_x: max_x = cx
                    if cy < min_y: min_y = cy
                    if cy > max_y: max_y = cy
                    if cx > 0 and mask2[cur - 1] and not visited[cur - 1]:
                        visited[cur - 1] = 1; q.append(cur - 1)
                    if cx + 1 < w and mask2[cur + 1] and not visited[cur + 1]:
                        visited[cur + 1] = 1; q.append(cur + 1)
                    if cy > 0 and mask2[cur - w] and not visited[cur - w]:
                        visited[cur - w] = 1; q.append(cur - w)
                    if cy + 1 < h and mask2[cur + w] and not visited[cur + w]:
                        visited[cur + w] = 1; q.append(cur + w)
                bw = max_x - min_x + 1
                bh = max_y - min_y + 1
                aspect = bh / bw
                fill = area / (bw * bh)
                if (
                    w * 0.025 <= bw <= w * 0.25
                    and h * 0.09 <= bh <= h * 0.70
                    and 1.4 <= aspect <= 6.8
                    and fill >= 0.18
                ):
                    comps.append({
                        "min_x": min_x, "max_x": max_x, "min_y": min_y, "max_y": max_y,
                        "bw": bw, "bh": bh, "cx": (min_x + max_x) / 2.0, "cy": (min_y + max_y) / 2.0
                    })

        if len(comps) < 3:
            continue

        best_cluster = []
        best_score = -1.0
        for ref in comps:
            group = [
                c for c in comps
                if 0.76 <= c["bw"] / ref["bw"] <= 1.28 and 0.80 <= c["bh"] / ref["bh"] <= 1.24
            ]
            score = len(group) * 1000.0 + sum(g["bw"] * g["bh"] for g in group) / (w * h)
            if score > best_score:
                best_score = score
                best_cluster = group

        if best_score > best_meta_score:
            best_meta_score = best_score
            best_boxes = best_cluster

    if not best_boxes:
        raise RuntimeError("Không phát hiện được ống nghiệm nào trong ảnh.")

    med_h = median_int([b["bh"] for b in best_boxes])
    med_w = median_int([b["bw"] for b in best_boxes])

    # Group into rows top-to-bottom, left-to-right
    rows = []
    for box in sorted(best_boxes, key=lambda b: b["cy"]):
        placed = False
        for row in rows:
            rcy = sum(r["cy"] for r in row) / len(row)
            if abs(box["cy"] - rcy) < med_h * 0.55:
                row.append(box)
                placed = True
                break
        if not placed:
            rows.append([box])

    rows.sort(key=lambda r: r[0]["cy"])
    ordered = []
    for r_idx, row in enumerate(rows):
        row.sort(key=lambda b: b["cx"])
        ry0 = median_int([b["min_y"] for b in row])
        ry1 = median_int([b["max_y"] for b in row])
        for b in row:
            half_w = min(b["bw"], med_w * 1.05) / 2.0
            x0 = max(0, round((b["cx"] - half_w) / scale))
            x1 = min(orig_w - 1, round((b["cx"] + half_w) / scale))
            y0 = max(0, round(ry0 / scale))
            y1 = min(orig_h - 1, round(ry1 / scale))
            ordered.append({"row": r_idx, "x0": x0, "y0": y0, "x1": x1, "y1": y1, "w": x1 - x0, "h": y1 - y0})

    # Detect liquid vertical bounds
    top_fracs, bot_fracs = [], []
    for box in ordered:
        sx = min(orig_w - 1, round(box["x0"] + box["w"] * 0.60))
        first_b = last_b = -1
        for y in range(box["y0"], box["y1"] + 1):
            r, g, b = get_orig(sx, y)
            _, s, l = rgb_to_hsl(r, g, b)
            if (s > 46 and 20 < l < 90) or (l > 76 and rgb_dist((r, g, b), global_bg) > 95):
                if first_b == -1:
                    first_b = y
                last_b = y
        if first_b != -1 and last_b - first_b > box["h"] * 0.55:
            top_fracs.append((first_b - box["y0"]) / box["h"])
            bot_fracs.append((last_b - box["y0"]) / box["h"])

    top_frac, bot_frac = 0.10, 0.92
    if top_fracs:
        raw_top = min(top_fracs)
        t_est = raw_top if 0.03 <= raw_top <= 0.22 else 0.10
        b_med = sorted(bot_fracs)[len(bot_fracs) // 2]
        if 0.62 <= b_med - t_est <= 0.96:
            top_frac, bot_frac = t_est, b_med

    def sample_patch(box, band_y0, band_h, fx0, fx1):
        sy0 = max(0, round(band_y0 + band_h * 0.30))
        sy1 = min(orig_h - 1, round(band_y0 + band_h * 0.70))
        sx0 = max(0, round(box["x0"] + box["w"] * fx0))
        sx1 = min(orig_w - 1, round(box["x0"] + box["w"] * fx1))
        step_x = max(1, (sx1 - sx0) // 10)
        step_y = max(1, (sy1 - sy0) // 8)
        rs, gs, bs = [], [], []
        for y in range(sy0, sy1 + 1, step_y):
            for x in range(sx0, sx1 + 1, step_x):
                r, g, b = get_orig(x, y)
                rs.append(r); gs.append(g); bs.append(b)
        rgb = (median_int(rs), median_int(gs), median_int(bs))
        dev = sum(abs(rs[i] - rgb[0]) + abs(gs[i] - rgb[1]) + abs(bs[i] - rgb[2]) for i in range(len(rs)))
        return rgb, (dev / len(rs) if rs else 999.0)

    raw_slots = []
    filled_samples = []

    for box in ordered:
        near_bg = get_orig(max(0, box["x0"] - 8), (box["y0"] + box["y1"]) // 2)
        local_bg = near_bg if rgb_dist(near_bg, global_bg) < 55 else global_bg

        liq_y0 = box["y0"] + box["h"] * top_frac
        liq_h = box["h"] * (bot_frac - top_frac)
        band_h = liq_h / capacity

        sampled = []
        for s in range(capacity):
            layer_from_top = capacity - 1 - s
            band_y0 = liq_y0 + layer_from_top * band_h
            r_rgb, r_dev = sample_patch(box, band_y0, band_h, 0.50, 0.72)
            m_rgb, m_dev = sample_patch(box, band_y0, band_h, 0.36, 0.56)
            l_rgb, l_dev = sample_patch(box, band_y0, band_h, 0.24, 0.42)
            chosen_rgb = r_rgb
            if r_dev > 28 and m_dev < r_dev * 0.7:
                chosen_rgb = m_rgb
            elif r_dev > 35 and l_dev < r_dev * 0.6:
                chosen_rgb = l_rgb
            is_empty = max(chosen_rgb) <= 32 or rgb_dist(chosen_rgb, local_bg) <= 26
            sampled.append((chosen_rgb, is_empty))

        top_filled = capacity - 1
        while top_filled >= 0 and sampled[top_filled][1]:
            top_filled -= 1

        tube_indices = []
        for s in range(top_filled + 1):
            rgb = sampled[s][0]
            tube_indices.append(len(filled_samples))
            filled_samples.append({"rgb": rgb, "lab": rgb_to_lab(*rgb)})
        raw_slots.append(tube_indices)

    # Agglomerative CIELAB clustering
    n = len(filled_samples)
    exact_mult = (n % capacity == 0)
    target_k = (n // capacity) if exact_mult else None

    clusters = [{"members": [i]} for i in range(n)]

    def avg_link(c1, c2):
        tot = 0.0
        for i in c1["members"]:
            li = filled_samples[i]["lab"]
            for j in c2["members"]:
                tot += lab_dist(li, filled_samples[j]["lab"])
        return tot / (len(c1["members"]) * len(c2["members"]))

    while len(clusters) > 1:
        if target_k is not None and len(clusters) <= target_k:
            break
        best_i = best_j = -1
        best_d = 1e9
        for i in range(len(clusters)):
            for j in range(i + 1, len(clusters)):
                d = avg_link(clusters[i], clusters[j])
                if target_k is not None and len(clusters[i]["members"]) + len(clusters[j]["members"]) > capacity:
                    d += 22.0
                if d < best_d:
                    best_d, best_i, best_j = d, i, j
        if target_k is None and best_d > 19.0:
            break
        clusters[best_i]["members"].extend(clusters[best_j]["members"])
        clusters.pop(best_j)

    assignments = [0] * n
    for cid, cl in enumerate(clusters):
        for idx in cl["members"]:
            assignments[idx] = cid

    # Build palette ordered by first appearance
    id_map = {}
    palette = []
    for i in range(n):
        old_id = assignments[i]
        if old_id not in id_map:
            new_id = len(palette)
            id_map[old_id] = new_id
            members = [k for k in range(n) if assignments[k] == old_id]
            rgb = (
                median_int([filled_samples[k]["rgb"][0] for k in members]),
                median_int([filled_samples[k]["rgb"][1] for k in members]),
                median_int([filled_samples[k]["rgb"][2] for k in members]),
            )
            palette.append({"id": new_id, "rgb": rgb, "name": suggest_color_name(rgb), "count": len(members)})
        assignments[i] = id_map[old_id]

    # Disambiguate duplicate color names
    name_counts = {}
    for p in palette:
        name_counts[p["name"]] = name_counts.get(p["name"], 0) + 1
    seen_names = {}
    for p in palette:
        if name_counts[p["name"]] > 1:
            seen_names[p["name"]] = seen_names.get(p["name"], 0) + 1
            p["name"] = f"{p['name']} {seen_names[p['name']]}"

    tubes = [tuple(assignments[idx] for idx in t_idxs) for t_idxs in raw_slots]
    return tubes, palette, [b["row"] for b in ordered]


# --- Exact Optimal A* Solver ---

def heuristic_full(state, num_colors):
    runs = 0
    bottom_colors = set()
    for t in state:
        if not t:
            continue
        runs += 1
        bottom_colors.add(t[0])
        for k in range(1, len(t)):
            if t[k] != t[k - 1]:
                runs += 1
    z = num_colors - len(bottom_colors)
    return (runs - num_colors) + z


def heuristic_mono(state):
    trans = 0
    for t in state:
        for k in range(1, len(t)):
            if t[k] != t[k - 1]:
                trans += 1
    return trans


def is_goal_full(state, cap):
    for t in state:
        if not t:
            continue
        if len(t) != cap or len(set(t)) != 1:
            return False
    return True


def is_goal_mono(state):
    return all(len(set(t)) <= 1 for t in state)


def solve_astar(tubes, capacity=4, goal_mode="full", weight=1.0, max_nodes=300000):
    t0 = time.time()
    initial = tuple(tuple(t) for t in tubes)
    colors = sorted({c for t in initial for c in t})
    num_colors = len(colors)
    for c in colors:
        cnt = sum(t.count(c) for t in initial)
        if cnt != capacity:
            raise ValueError(f"Màu #{c + 1} có {cnt}/{capacity} ô — dữ liệu ảnh không hợp lệ.")

    goal_fn = is_goal_mono if goal_mode == "mono" else (lambda s: is_goal_full(s, capacity))
    h_fn = heuristic_mono if goal_mode == "mono" else (lambda s: heuristic_full(s, num_colors))

    start_key = tuple(sorted(initial))
    best_g = {start_key: 0}
    h0 = h_fn(initial)
    pq = [(h0 * weight, h0, 0, 0, initial)]
    parents = {0: (None, None)}
    next_id = 1
    expanded = 0

    while pq:
        f, h, g, nid, state = heapq.heappop(pq)
        key = tuple(sorted(state))
        if g > best_g.get(key, 10**9):
            continue
        if goal_fn(state):
            path = []
            cur = nid
            while cur != 0:
                prev_id, mv = parents[cur]
                path.append(mv)
                cur = prev_id
            path.reverse()
            return {
                "solved": True,
                "optimal": weight == 1.0,
                "moves": path,
                "expanded": expanded,
                "visited": len(best_g),
                "elapsed_ms": round((time.time() - t0) * 1000),
            }
        expanded += 1
        if expanded >= max_nodes:
            return {"solved": False, "limit_reached": True, "expanded": expanded}

        n = len(state)
        for i in range(n):
            ti = state[i]
            if not ti:
                continue
            if len(ti) == capacity and len(set(ti)) == 1:
                continue
            top = ti[-1]
            run = 1
            while run < len(ti) and ti[-1 - run] == top:
                run += 1
            mono_i = (run == len(ti))
            tried_empty = False

            for j in range(n):
                if i == j:
                    continue
                tj = state[j]
                space = capacity - len(tj)
                if space == 0:
                    continue
                if not tj:
                    if mono_i or tried_empty:
                        continue
                    tried_empty = True
                elif tj[-1] != top:
                    continue

                amt = min(run, space)
                nxt = list(state)
                nxt[i] = ti[:-amt]
                nxt[j] = tj + (top,) * amt
                nxt_t = tuple(nxt)
                nk = tuple(sorted(nxt_t))
                ng = g + 1
                if ng < best_g.get(nk, 10**9):
                    best_g[nk] = ng
                    nh = h_fn(nxt_t)
                    cid = next_id
                    next_id += 1
                    parents[cid] = (nid, (i, j, amt, top))
                    heapq.heappush(pq, (ng + nh * weight, nh, ng, cid, nxt_t))

    return {"solved": False, "unsolvable": True, "expanded": expanded, "visited": len(best_g)}


def main():
    parser = argparse.ArgumentParser(description="Giải tối ưu ngắn nhất trò chơi Water Sort từ ảnh chụp màn hình.")
    parser.add_argument("image", help="Đường dẫn tới ảnh màn chơi (PNG, JPG, WebP, HEIC...)")
    parser.add_argument("--capacity", type=int, default=4, help="Sức chứa mỗi ống nghiệm (mặc định: 4)")
    parser.add_argument("--goal", choices=["full", "mono"], default="full", help="full: gom đủ ống (mặc định); mono: chỉ cần mỗi ống 1 màu")
    args = parser.parse_args()

    tubes, palette, rows = detect_board_from_image(args.image, capacity=args.capacity)
    print(f"Phát hiện: {len(tubes)} ống nghiệm ({max(rows) + 1} hàng), {len(palette)} màu")
    for idx, t in enumerate(tubes, 1):
        names = [palette[c]["name"] for c in reversed(t)] if t else ["(Trống)"]
        print(f"  Ống {idx:2d} [hàng {rows[idx - 1] + 1}] (trên -> dưới): {', '.join(names)}")

    print("\nĐang tìm lời giải ngắn nhất (A*)...")
    res = solve_astar(tubes, capacity=args.capacity, goal_mode=args.goal, weight=1.0)
    if not res["solved"] and res.get("limit_reached"):
        print("Không gian trạng thái lớn, chuyển sang A* nhanh (gần tối ưu)...")
        res = solve_astar(tubes, capacity=args.capacity, goal_mode=args.goal, weight=1.6)

    if not res["solved"]:
        print("Không tìm được lời giải (màn chơi có thể bị bế tắc hoặc nhận diện sai màu).")
        sys.exit(1)

    tag = "tối ưu tuyệt đối" if res["optimal"] else "gần tối ưu"
    print(f"\nTìm thấy lời giải {len(res['moves'])} bước ({tag}, duyệt {res['expanded']} trạng thái trong {res['elapsed_ms']}ms):")
    for step, (src, dst, amt, col) in enumerate(res["moves"], 1):
        print(f"  {step:2d}. Ống {src + 1:2d} -> Ống {dst + 1:2d}  ({amt}x {palette[col]['name']})")


if __name__ == "__main__":
    main()
