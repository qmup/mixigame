#!/usr/bin/env python3
"""
jigsaw_solver.py - Zero-dependency Jigsaw Shift Puzzle Solver from Screenshot (macOS / Python 3)

Usage:
    python3 jigsaw_solver.py path/to/jigsaw.jpg
    python3 jigsaw_solver.py path/to/jigsaw.jpg --out solved.png
"""

import argparse
import math
import os
import random
import struct
import subprocess
import sys
import tempfile
import time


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


def save_rgb_image(path, w, h, rgb_buf):
    stride = ((w * 3 + 3) // 4) * 4
    bmp_body = bytearray(stride * h)
    for y in range(h):
        src_row = y * w * 3
        dst_row = (h - 1 - y) * stride
        for x in range(w):
            sp = src_row + x * 3
            dp = dst_row + x * 3
            bmp_body[dp] = rgb_buf[sp + 2]
            bmp_body[dp + 1] = rgb_buf[sp + 1]
            bmp_body[dp + 2] = rgb_buf[sp]
    hdr = struct.pack("<2sIHHI", b"BM", 54 + len(bmp_body), 0, 0, 54)
    dib = struct.pack("<IiiHHIIiiII", 40, w, h, 1, 24, 0, len(bmp_body), 2835, 2835, 0, 0)

    ext = os.path.splitext(path)[1].lower()
    if ext == ".bmp":
        with open(path, "wb") as f:
            f.write(hdr + dib + bmp_body)
        return

    with tempfile.NamedTemporaryFile(suffix=".bmp", delete=False) as tmp:
        tmp_path = tmp.name
    try:
        with open(tmp_path, "wb") as f:
            f.write(hdr + dib + bmp_body)
        fmt = "jpeg" if ext in (".jpg", ".jpeg") else "png"
        subprocess.run(["sips", "-s", "format", fmt, tmp_path, "--out", path], check=True, capture_output=True)
    finally:
        if os.path.exists(tmp_path):
            os.remove(tmp_path)


def rgb_to_lab(r, g, b):
    sr, sg, sb = r / 255.0, g / 255.0, b / 255.0
    sr = ((sr + 0.055) / 1.055) ** 2.4 if sr > 0.04045 else sr / 12.92
    sg = ((sg + 0.055) / 1.055) ** 2.4 if sg > 0.04045 else sg / 12.92
    sb = ((sb + 0.055) / 1.055) ** 2.4 if sb > 0.04045 else sb / 12.92
    x = (sr * 0.4124564 + sg * 0.3575761 + sb * 0.1804375) / 0.95047
    y = (sr * 0.2126729 + sg * 0.7151522 + sb * 0.0721750)
    z = (sr * 0.0193339 + sg * 0.1191920 + sb * 0.9503041) / 1.08883
    fx = x ** (1.0 / 3.0) if x > 0.008856 else 7.787 * x + 16.0 / 116.0
    fy = y ** (1.0 / 3.0) if y > 0.008856 else 7.787 * y + 16.0 / 116.0
    fz = z ** (1.0 / 3.0) if z > 0.008856 else 7.787 * z + 16.0 / 116.0
    return (116.0 * fy - 16.0, 500.0 * (fx - fy), 200.0 * (fy - fz))


def median_val(vals):
    s = sorted(vals)
    m = len(s) // 2
    return s[m] if len(s) % 2 else (s[m - 1] + s[m]) / 2.0


def find_periodic_peaks(proj, lo, hi, min_ratio, smooth_half):
    n = len(proj)
    sm = [0.0] * n
    win = smooth_half * 2 + 1
    max_sm = 0.0
    for i in range(lo, hi):
        a = max(lo, i - smooth_half)
        b = min(hi, i + smooth_half + 1)
        v = sum(proj[a:b]) / win
        sm[i] = v
        if v > max_sm:
            max_sm = v
    min_val = max_sm * min_ratio
    raw = []
    for i in range(lo + smooth_half, hi - smooth_half):
        if sm[i] >= min_val and sm[i] >= max(sm[i - smooth_half : i + smooth_half + 1]):
            if not raw or i - raw[-1] >= smooth_half * 2:
                raw.append(i)
    if len(raw) < 2:
        return raw
    med_d = median_val([raw[i] - raw[i - 1] for i in range(1, len(raw))])
    clean = [raw[0]]
    for pk in raw[1:]:
        if pk - clean[-1] >= med_d * 0.72:
            clean.append(pk)
    if len(clean) < 2:
        return clean
    span = clean[-1] - clean[0]
    cnt = round(span / med_d) + 1
    pitch = span / max(1, cnt - 1)
    c0 = sum(pk - round((pk - clean[0]) / pitch) * pitch for pk in clean) / len(clean)
    return [c0 + i * pitch for i in range(cnt)]


def detect_jigsaw(w, h, rgb):
    def get_px(x, y):
        p = (y * w + x) * 3
        return (rgb[p], rgb[p + 1], rgb[p + 2])

    # Dominant tray background color
    bins = {}
    x0, x1 = int(w * 0.04), int(w * 0.96)
    y0, y1 = int(h * 0.05), int(h * 0.95)
    sx = max(1, (x1 - x0) // 110)
    sy = max(1, (y1 - y0) // 110)
    for y in range(y0, y1, sy):
        for x in range(x0, x1, sx):
            r, g, b = get_px(x, y)
            k = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4)
            if k in bins:
                c, sr, sg, sb = bins[k]
                bins[k] = (c + 1, sr + r, sg + g, sb + b)
            else:
                bins[k] = (1, r, g, b)
    best = max(bins.values(), key=lambda t: t[0])
    bg = (round(best[1] / best[0]), round(best[2] / best[0]), round(best[3] / best[0]))

    bg_luma = (bg[0] + bg[1] + bg[2]) / 3.0
    fg_thresh = 16
    flood_bg_thresh = 22

    def d_bg_at(x, y):
        if x < 0 or x >= w or y < 0 or y >= h:
            return 0
        r, g, b = get_px(x, y)
        return abs(r - bg[0]) + abs(g - bg[1]) + abs(b - bg[2])

    def is_bg(x, y):
        return d_bg_at(x, y) <= 24

    def is_fg(x, y):
        return d_bg_at(x, y) > fg_thresh

    # Detect inner tray bounds
    max_mx, max_my = int(w * 0.08), int(h * 0.09)
    x_lo, x_hi = int(w * 0.03), int(w * 0.97)
    y_lo, y_hi = int(h * 0.05), int(h * 0.95)
    for x in range(2, max_mx):
        pts = [is_bg(x, y) for y in range(max_my, h - max_my, 4)]
        if pts and sum(pts) / len(pts) > 0.72:
            x_lo = x; break
    for x in range(w - 3, w - max_mx, -1):
        pts = [is_bg(x, y) for y in range(max_my, h - max_my, 4)]
        if pts and sum(pts) / len(pts) > 0.72:
            x_hi = x; break
    for y in range(2, max_my):
        pts = [is_bg(x, y) for x in range(x_lo, x_hi, 4)]
        if pts and sum(pts) / len(pts) > 0.72:
            y_lo = y; break
    for y in range(h - 3, h - max_my, -1):
        pts = [is_bg(x, y) for x in range(x_lo, x_hi, 4)]
        if pts and sum(pts) / len(pts) > 0.72:
            y_hi = y; break

    # 1. Detect rows (ys) from Y projection first (unaffected by centered/half-shifted rows)
    y_proj = [0] * h
    for y in range(y_lo, y_hi):
        for x in range(x_lo, x_hi):
            if is_fg(x, y):
                y_proj[y] += 1

    ys = find_periodic_peaks(y_proj, y_lo, y_hi, 0.20, max(6, round((y_hi - y_lo) * 0.022)))
    if len(ys) < 2:
        raise RuntimeError("Không phát hiện được lưới mảnh ghép trong ảnh.")

    pitch_y = (ys[-1] - ys[0]) / (len(ys) - 1)
    band_h = round(pitch_y * 0.48)
    row_projs = []
    row_totals = []
    for r_idx, cy in enumerate(ys):
        rp = [0] * w
        ya = max(y_lo, round(cy - band_h))
        yb = min(y_hi - 1, round(cy + band_h))
        tot = 0
        for y in range(ya, yb + 1):
            for x in range(x_lo, x_hi):
                if is_fg(x, y):
                    rp[x] += 1
                    tot += 1
        row_projs.append(rp)
        row_totals.append(tot)

    max_row_tot = max(row_totals) if row_totals else 1
    full_row_cnt = sum(1 for idx, t in enumerate(row_totals) if idx < len(ys) - 1 and t >= max_row_tot * 0.82)
    x_proj_full = [0] * w
    for r_idx, rp in enumerate(row_projs):
        use_row = (len(ys) == 1) or (
            (r_idx < len(ys) - 1 and row_totals[r_idx] >= max_row_tot * 0.82)
            if full_row_cnt > 0 else (row_totals[r_idx] >= max_row_tot * 0.82)
        )
        if use_row:
            for x in range(x_lo, x_hi):
                x_proj_full[x] += rp[x]

    xs_full = find_periodic_peaks(x_proj_full, x_lo, x_hi, 0.18, max(6, round(pitch_y * 0.22)))
    if len(xs_full) < 2:
        raise RuntimeError("Không phát hiện được lưới mảnh ghép trong ảnh.")

    pitch_x = (xs_full[-1] - xs_full[0]) / (len(xs_full) - 1)
    c0_full = xs_full[0]
    pitch = min(pitch_x, pitch_y)

    # Helper: Outside-in flood-fill silhouette keeping ONLY connected component containing piece center
    mask_rx = max(10, round(pitch_x * 0.50))
    mask_ry = max(10, round(pitch_y * 0.50))
    mask_w = mask_rx * 2 + 1
    mask_h = mask_ry * 2 + 1

    def build_silhouette(cx_f, cy_f):
        icx, icy = round(cx_f), round(cy_f)
        mx0, my0 = icx - mask_rx, icy - mask_ry
        bg_mask = bytearray(mask_w * mask_h)
        q = []

        def try_bg(lx, ly):
            idx = ly * mask_w + lx
            if bg_mask[idx]:
                return
            if d_bg_at(mx0 + lx, my0 + ly) <= flood_bg_thresh:
                bg_mask[idx] = 1
                q.append(idx)

        for lx in range(mask_w):
            try_bg(lx, 0)
            try_bg(lx, mask_h - 1)
        for ly in range(mask_h):
            try_bg(0, ly)
            try_bg(mask_w - 1, ly)

        qi = 0
        while qi < len(q):
            cur = q[qi]; qi += 1
            lx = cur % mask_w
            ly = cur // mask_w
            if lx > 0: try_bg(lx - 1, ly)
            if lx + 1 < mask_w: try_bg(lx + 1, ly)
            if ly > 0: try_bg(lx, ly - 1)
            if ly + 1 < mask_h: try_bg(lx, ly + 1)

        piece_mask = bytearray(mask_w * mask_h)
        seed = -1
        seed_r = max(2, round(pitch * 0.08))
        for rad in range(seed_r + 1):
            for dy in range(-rad, rad + 1):
                for dx in range(-rad, rad + 1):
                    idx = (mask_ry + dy) * mask_w + (mask_rx + dx)
                    if not bg_mask[idx]:
                        seed = idx
                        break
                if seed >= 0:
                    break
            if seed >= 0:
                break

        area = 0
        if seed >= 0:
            piece_mask[seed] = 1
            q2 = [seed]
            qi2 = 0
            area = 1
            while qi2 < len(q2):
                cur = q2[qi2]; qi2 += 1
                lx = cur % mask_w
                ly = cur // mask_w
                if lx > 0:
                    ni = cur - 1
                    if not bg_mask[ni] and not piece_mask[ni]:
                        piece_mask[ni] = 1; q2.append(ni); area += 1
                if lx + 1 < mask_w:
                    ni = cur + 1
                    if not bg_mask[ni] and not piece_mask[ni]:
                        piece_mask[ni] = 1; q2.append(ni); area += 1
                if ly > 0:
                    ni = cur - mask_w
                    if not bg_mask[ni] and not piece_mask[ni]:
                        piece_mask[ni] = 1; q2.append(ni); area += 1
                if ly + 1 < mask_h:
                    ni = cur + mask_w
                    if not bg_mask[ni] and not piece_mask[ni]:
                        piece_mask[ni] = 1; q2.append(ni); area += 1

        return mx0, my0, piece_mask, area

    # 2. Per-row horizontal phase alignment (supports both 0-shift and 0.5-pitch centered rows)
    core_half = max(4, round(pitch_x * 0.24))
    gap_half = max(2, round(pitch_x * 0.10))
    probe_r = max(5, round(pitch * 0.18))
    probe_s = max(1, round(probe_r / 5))
    raw_centers = []

    for r_idx, cy in enumerate(ys):
        rp = row_projs[r_idx]
        best_shift = 0.0
        best_sc = -1e18
        steps = max(20, round(pitch_x * 2))
        for si in range(steps):
            sh = (si / steps) * pitch_x
            x = c0_full + sh
            while x - pitch_x >= x_lo + pitch_x * 0.20:
                x -= pitch_x
            sc = 0.0
            while x <= x_hi - pitch_x * 0.20:
                ix = round(x)
                gx = round(x + pitch_x * 0.5)
                a1, b1 = max(x_lo, ix - core_half), min(x_hi, ix + core_half + 1)
                a2, b2 = max(x_lo, gx - gap_half), min(x_hi, gx + gap_half + 1)
                sc += sum(rp[a1:b1]) - 1.4 * sum(rp[a2:b2])
                x += pitch_x
            if sc > best_sc:
                best_sc = sc
                best_shift = sh

        frac = best_shift / pitch_x
        if frac < 0.14 or frac > 0.86:
            snapped = 0.0
        elif abs(frac - 0.5) < 0.14:
            snapped = 0.5 * pitch_x
        else:
            snapped = best_shift

        x_start = c0_full + snapped
        while x_start - pitch_x >= x_lo + pitch_x * 0.25:
            x_start -= pitch_x

        col_idx = 0
        cx = x_start
        while cx <= x_hi - pitch_x * 0.25:
            fg_cnt = tot = 0
            for oy in range(-probe_r, probe_r + 1, probe_s):
                for ox in range(-probe_r, probe_r + 1, probe_s):
                    tot += 1
                    if is_fg(round(cx + ox), round(cy + oy)):
                        fg_cnt += 1
            fg_frac = fg_cnt / tot if tot else 0.0
            occupied = fg_frac >= 0.28
            if not occupied and fg_frac >= 0.08:
                _, _, _, area = build_silhouette(cx, cy)
                if area >= pitch * pitch * 0.22:
                    occupied = True
            if occupied:
                raw_centers.append((r_idx, col_idx, cx, cy))
                col_idx += 1
            cx += pitch_x

    # 3. Brightness-invariant core boundary & bevel detection
    sh1, sh2 = round(pitch * 0.19), round(pitch * 0.23)
    d_min, d_max = max(6, round(pitch * 0.21)), round(pitch * 0.42)

    def find_bevel(axis, sign):
        best_b_d = -1
        best_b_drop = -1e9
        best_b_lum = 0.0
        best_fg_d = d_min
        best_fg_drop = -1e9
        last_fg = d_min
        for d in range(d_min, d_max + 1):
            ls = lo = fc = fco = cnt = 0
            for _, _, cx, cy in raw_centers:
                for s in (-sh2, -sh1, sh1, sh2):
                    x = round(cx + (sign * d if axis == "x" else s))
                    y = round(cy + (sign * d if axis == "y" else s))
                    xo = round(cx + (sign * (d + 2) if axis == "x" else s))
                    yo = round(cy + (sign * (d + 2) if axis == "y" else s))
                    if 0 <= x < w and 0 <= y < h and 0 <= xo < w and 0 <= yo < h:
                        r_, g_, b_ = get_px(x, y)
                        ro_, go_, bo_ = get_px(xo, yo)
                        ls += (r_ + g_ + b_) / 3.0
                        lo += (ro_ + go_ + bo_) / 3.0
                        cnt += 1
                        if is_fg(x, y): fc += 1
                        if is_fg(xo, yo): fco += 1
            if not cnt:
                continue
            avg_l = ls / cnt
            l_drop = (ls - lo) / cnt
            fg_f = fc / cnt
            fg_drop = (fc - fco) / cnt
            if fg_f >= 0.55:
                last_fg = d
            if fg_f >= 0.70:
                if l_drop > best_b_drop:
                    best_b_drop = l_drop
                    best_b_d = d
                    best_b_lum = avg_l
                if fg_drop > best_fg_drop:
                    best_fg_drop = fg_drop
                    best_fg_d = d
        if best_b_d >= 0 and best_b_drop > 28.0 and best_b_lum > bg_luma + 22.0:
            return best_b_d, True
        return (best_fg_d if best_fg_drop > 0.35 else last_fg), False

    off_L, hbL = find_bevel("x", -1)
    off_R, hbR = find_bevel("x", +1)
    off_T, hbT = find_bevel("y", -1)
    off_B, hbB = find_bevel("y", +1)
    has_bevel = hbL or hbR or hbT or hbB
    core_w = off_L + off_R
    core_h = off_T + off_B
    hw, hh = core_w / 2.0, core_h / 2.0

    pieces = []
    for r, c, cx, cy in raw_centers:
        xL, xR = cx - off_L, cx + off_R
        yT, yB = cy - off_T, cy + off_B
        pieces.append({
            "id": len(pieces), "tray_r": r, "tray_c": c,
            "xL": xL, "xR": xR, "yT": yT, "yB": yB,
            "cx": (xL + xR) / 2.0, "cy": (yT + yB) / 2.0,
            "e": {},
        })

    # 4. Classify edges via flood-fill piece silhouettes
    silhouettes = [build_silhouette(p["cx"], p["cy"]) for p in pieces]
    out_s, out_e, out_w = max(3, int(core_w * 0.10 + 0.5)), max(6, int(core_w * 0.23 + 0.5)), max(2, int(core_w * 0.08 + 0.5))
    in_s, in_e, in_w = 0, max(4, int(core_w * 0.11 + 0.5)), max(2, int(core_w * 0.06 + 0.5))

    for idx, p in enumerate(pieces):
        mx0, my0, pmask, area = silhouettes[idx]
        use_sil = area >= core_w * core_h * 0.45

        def is_piece_px(gx, gy):
            if not use_sil:
                return is_fg(gx, gy)
            lx, ly = round(gx) - mx0, round(gy) - my0
            return 0 <= lx < mask_w and 0 <= ly < mask_h and pmask[ly * mask_w + lx] == 1

        for side in ("T", "R", "B", "L"):
            bd = hh if side in ("T", "B") else hw
            of = ot = inf = int_ = 0
            for d in range(int(bd + out_s + 0.5), int(bd + out_e + 0.5) + 1):
                for s in range(-out_w, out_w + 1):
                    x = int(p["cx"] + (-d if side == "L" else d if side == "R" else s) + 0.5)
                    y = int(p["cy"] + (-d if side == "T" else d if side == "B" else s) + 0.5)
                    ot += 1
                    if is_piece_px(x, y): of += 1
            for d in range(int(bd - in_e + 0.5), int(bd - in_s + 0.5) + 1):
                for s in range(-in_w, in_w + 1):
                    x = int(p["cx"] + (-d if side == "L" else d if side == "R" else s) + 0.5)
                    y = int(p["cy"] + (-d if side == "T" else d if side == "B" else s) + 0.5)
                    int_ += 1
                    if is_piece_px(x, y): inf += 1
            p["e"][side] = 1 if of / ot > 0.45 else (-1 if inf / int_ < 0.65 else 0)

    R = sum(1 for p in pieces if p["e"]["L"] == 0)
    C = sum(1 for p in pieces if p["e"]["T"] == 0)
    if R * C != len(pieces):
        raise RuntimeError(f"Số mảnh ({len(pieces)}) không khớp với kích thước viền nhận diện ({R}x{C}).")

    # 5. Detect exact tab/blank depth directly from silhouettes
    u_tab = round(core_w * 0.255)
    tab_depths, blank_depths = [], []
    u_max_scan = round(core_w * 0.42)
    for idx, p in enumerate(pieces):
        mx0, my0, pmask, area = silhouettes[idx]
        if area < core_w * core_h * 0.45:
            continue
        for side, edge_pos, sign in (("R", p["xR"], 1), ("L", p["xL"], -1)):
            if p["e"][side] == 1:
                far = 0
                for u in range(1, u_max_scan + 1):
                    lx, ly = round(edge_pos + sign * u) - mx0, round(p["cy"]) - my0
                    if 0 <= lx < mask_w and 0 <= ly < mask_h and pmask[ly * mask_w + lx] == 1:
                        far = u
                if far >= round(core_w * 0.14):
                    tab_depths.append(far)
            elif p["e"][side] == -1:
                far = 0
                for u in range(1, u_max_scan + 1):
                    lx, ly = round(edge_pos - sign * u) - mx0, round(p["cy"]) - my0
                    if not (0 <= lx < mask_w and 0 <= ly < mask_h and pmask[ly * mask_w + lx] == 1):
                        far = u
                if far >= round(core_w * 0.14):
                    blank_depths.append(far)
    if tab_depths:
        u_tab = round(median_val(tab_depths))
    u_blank = max(u_tab, round(median_val(blank_depths))) if blank_depths else u_tab

    inset1 = max(3, round(core_w * 0.06)) if has_bevel else max(1, round(core_w * 0.03))
    inset2 = inset1 + max(2, round(core_w * 0.04))
    sh_start, sh_end = round(core_w * 0.215), round(core_w * 0.435)
    sh_step = max(1, round(core_w / 50))
    tab_span = max(2, round(core_w * 0.08))
    shoulder_vs = list(range(-sh_end, -sh_start + 1, sh_step)) + list(range(sh_start, sh_end + 1, sh_step))

    lab_cache = {}
    def get_lab(x, y):
        cx_ = max(0, min(w - 1, round(x)))
        cy_ = max(0, min(h - 1, round(y)))
        k = cy_ * w + cx_
        v = lab_cache.get(k)
        if v is None:
            v = rgb_to_lab(*get_px(cx_, cy_))
            lab_cache[k] = v
        return v

    profiles = []
    for p in pieces:
        prof = {}
        for side in ("T", "R", "B", "L"):
            e = p["e"][side]
            if e == 0:
                prof[side] = None
                continue
            def to_xy(u_b, v):
                if side == "R": return p["xR"] + u_b, p["cy"] + v
                if side == "L": return p["xL"] - u_b, p["cy"] + v
                if side == "B": return p["cx"] + v, p["yB"] + u_b
                return p["cx"] + v, p["yT"] - u_b

            pts = []
            for v in shoulder_vs:
                pts.append((get_lab(*to_xy(-inset1, v)), get_lab(*to_xy(-inset2, v)), 1.0))
            for v in range(-tab_span, tab_span + 1, sh_step):
                if e == 1:
                    pts.append((get_lab(*to_xy(u_tab - inset1, v)), get_lab(*to_xy(u_tab - inset2, v)), 0.85))
                else:
                    pts.append((get_lab(*to_xy(-(u_blank + inset1), v)), get_lab(*to_xy(-(u_blank + inset2), v)), 0.85))
            prof[side] = pts
        profiles.append(prof)

    max_tray_cols = max((p["tray_c"] + 1 for p in pieces), default=len(xs_full))
    return {
        "bg": bg, "tray_rows": len(ys), "tray_cols": max_tray_cols,
        "R": R, "C": C, "core_w": core_w, "core_h": core_h,
        "u_tab": u_tab, "pieces": pieces, "profiles": profiles,
        "is_in_place": (len(ys) == R and max_tray_cols == C and len(pieces) == R * C),
    }


def solve_chain_held_karp(start, mids, end, cost_mat):
    INF = 1e9
    m = len(mids)
    if m == 0:
        return [start, end] if cost_mat[start][end] < INF else None
    full = (1 << m) - 1
    dp = [[INF] * m for _ in range(1 << m)]
    parent = [[-1] * m for _ in range(1 << m)]
    for i in range(m):
        c = cost_mat[start][mids[i]]
        if c < INF:
            dp[1 << i][i] = c
    for mask in range(1, full + 1):
        row = dp[mask]
        for last in range(m):
            if not (mask & (1 << last)):
                continue
            cur = row[last]
            if cur >= INF:
                continue
            u = mids[last]
            for nxt in range(m):
                if mask & (1 << nxt):
                    continue
                w_ = cost_mat[u][mids[nxt]]
                if w_ >= INF:
                    continue
                nm = mask | (1 << nxt)
                cand = cur + w_
                if cand < dp[nm][nxt]:
                    dp[nm][nxt] = cand
                    parent[nm][nxt] = last
    best_c, best_last = INF, -1
    for last in range(m):
        c = dp[full][last]
        if c < INF and cost_mat[mids[last]][end] < INF and c + cost_mat[mids[last]][end] < best_c:
            best_c = c + cost_mat[mids[last]][end]
            best_last = last
    if best_last == -1:
        return None
    seq = [0] * m
    mask, cur = full, best_last
    for pos in range(m - 1, -1, -1):
        seq[pos] = mids[cur]
        prev = parent[mask][cur]
        mask ^= (1 << cur)
        cur = prev
    return [start] + seq + [end]


def solve_jigsaw(det, trials=3):
    t0 = time.time()
    INF = 1e9
    pieces, profiles, R, C = det["pieces"], det["profiles"], det["R"], det["C"]
    N = len(pieces)

    def seam_dissim(pa, pb):
        tot = wsum = 0.0
        for (a1, a2, wt), (b1, b2, _) in zip(pa, pb):
            d1 = math.sqrt((a1[0]-b1[0])**2 + (a1[1]-b1[1])**2 + (a1[2]-b1[2])**2)
            pL = (a1[0]+0.5*(a1[0]-a2[0])) - (b1[0]+0.5*(b1[0]-b2[0]))
            pa_ = (a1[1]+0.5*(a1[1]-a2[1])) - (b1[1]+0.5*(b1[1]-b2[1]))
            pb_ = (a1[2]+0.5*(a1[2]-a2[2])) - (b1[2]+0.5*(b1[2]-b2[2]))
            d2 = math.sqrt(pL*pL + pa_*pa_ + pb_*pb_)
            tot += wt * ((0.55 * d1 + 0.45 * d2) ** 0.75)
            wsum += wt
        return tot / wsum

    Hraw = [[INF] * N for _ in range(N)]
    Vraw = [[INF] * N for _ in range(N)]
    for i in range(N):
        for j in range(N):
            if i == j: continue
            if pieces[i]["e"]["R"] != 0 and pieces[i]["e"]["R"] + pieces[j]["e"]["L"] == 0:
                Hraw[i][j] = seam_dissim(profiles[i]["R"], profiles[j]["L"])
            if pieces[i]["e"]["B"] != 0 and pieces[i]["e"]["B"] + pieces[j]["e"]["T"] == 0:
                Vraw[i][j] = seam_dissim(profiles[i]["B"], profiles[j]["T"])

    def build_norm(raw):
        rb = [(-1, INF)] * N
        cb = [(-1, INF)] * N
        for i in range(N):
            vals = sorted((raw[i][j], j) for j in range(N) if raw[i][j] < INF)
            if len(vals) >= 2: rb[i] = (vals[0][1], vals[1][0])
            elif len(vals) == 1: rb[i] = (vals[0][1], vals[0][0] + 1.0)
        for j in range(N):
            vals = sorted((raw[i][j], i) for i in range(N) if raw[i][j] < INF)
            if len(vals) >= 2: cb[j] = (vals[0][1], vals[1][0])
            elif len(vals) == 1: cb[j] = (vals[0][1], vals[0][0] + 1.0)
        norm = [[INF] * N for _ in range(N)]
        bb = set()
        for i in range(N):
            for j in range(N):
                d = raw[i][j]
                if d >= INF: continue
                ratio = 0.5 * (d / (rb[i][1] + 0.15) + d / (cb[j][1] + 0.15))
                is_bb = (rb[i][0] == j and cb[j][0] == i)
                if is_bb: bb.add((i, j))
                norm[i][j] = ratio * 3.5 + d * 0.55 - (0.75 if is_bb else 0.0)
        return norm, bb

    Hcost, Hbb = build_norm(Hraw)
    Vcost, Vbb = build_norm(Vraw)

    tl = [p["id"] for p in pieces if p["e"]["T"] == 0 and p["e"]["L"] == 0][0]
    tr = [p["id"] for p in pieces if p["e"]["T"] == 0 and p["e"]["R"] == 0][0]
    bl = [p["id"] for p in pieces if p["e"]["B"] == 0 and p["e"]["L"] == 0][0]
    br = [p["id"] for p in pieces if p["e"]["B"] == 0 and p["e"]["R"] == 0][0]
    top_mid = [p["id"] for p in pieces if p["e"]["T"] == 0 and p["e"]["L"] != 0 and p["e"]["R"] != 0]
    bot_mid = [p["id"] for p in pieces if p["e"]["B"] == 0 and p["e"]["L"] != 0 and p["e"]["R"] != 0]
    left_mid = [p["id"] for p in pieces if p["e"]["L"] == 0 and p["e"]["T"] != 0 and p["e"]["B"] != 0]
    right_mid = [p["id"] for p in pieces if p["e"]["R"] == 0 and p["e"]["T"] != 0 and p["e"]["B"] != 0]
    interior = [p["id"] for p in pieces if 0 not in p["e"].values()]

    top_row = solve_chain_held_karp(tl, top_mid, tr, Hcost)
    bot_row = solve_chain_held_karp(bl, bot_mid, br, Hcost)
    left_col = solve_chain_held_karp(tl, left_mid, bl, Vcost)
    right_col = solve_chain_held_karp(tr, right_mid, br, Vcost)

    init_grid = [[-1] * C for _ in range(R)]
    for c in range(C): init_grid[0][c] = top_row[c]; init_grid[R - 1][c] = bot_row[c]
    for r in range(R): init_grid[r][0] = left_col[r]; init_grid[r][C - 1] = right_col[r]

    def fits(grid, r, c, pid):
        e = pieces[pid]["e"]
        if (r == 0 and e["T"] != 0) or (r == R - 1 and e["B"] != 0): return False
        if (c == 0 and e["L"] != 0) or (c == C - 1 and e["R"] != 0): return False
        if r > 0 and grid[r - 1][c] != -1 and pieces[grid[r - 1][c]]["e"]["B"] + e["T"] != 0: return False
        if r + 1 < R and grid[r + 1][c] != -1 and pieces[grid[r + 1][c]]["e"]["T"] + e["B"] != 0: return False
        if c > 0 and grid[r][c - 1] != -1 and pieces[grid[r][c - 1]]["e"]["R"] + e["L"] != 0: return False
        if c + 1 < C and grid[r][c + 1] != -1 and pieces[grid[r][c + 1]]["e"]["L"] + e["R"] != 0: return False
        return True

    def cell_cost(grid, r, c, pid):
        cost = 0.0
        if r > 0 and grid[r - 1][c] != -1: cost += Vcost[grid[r - 1][c]][pid]
        if r + 1 < R and grid[r + 1][c] != -1: cost += Vcost[pid][grid[r + 1][c]]
        if c > 0 and grid[r][c - 1] != -1: cost += Hcost[grid[r][c - 1]][pid]
        if c + 1 < C and grid[r][c + 1] != -1: cost += Hcost[pid][grid[r][c + 1]]
        return cost

    def total_energy(grid):
        tot = 0.0
        for r in range(R):
            for c in range(C):
                if c + 1 < C: tot += Hcost[grid[r][c]][grid[r][c + 1]]
                if r + 1 < R: tot += Vcost[grid[r][c]][grid[r + 1][c]]
        return tot

    def fill_interior(base, rng=None):
        grid = [row[:] for row in base]
        rem = set(interior)
        nodes = [0]
        def dfs():
            if not rem: return True
            nodes[0] += 1
            if nodes[0] > 60000: return False
            best_cell = best_cands = best_key = None
            for r in range(1, R - 1):
                for c in range(1, C - 1):
                    if grid[r][c] != -1: continue
                    cands = []
                    for pid in rem:
                        if fits(grid, r, c, pid):
                            sc = cell_cost(grid, r, c, pid) + (rng.uniform(0, 0.75) if rng else 0.0)
                            cands.append((sc, pid))
                    if not cands: return False
                    cands.sort()
                    nbrs = (grid[r-1][c]!=-1)+(grid[r+1][c]!=-1)+(grid[r][c-1]!=-1)+(grid[r][c+1]!=-1)
                    margin = (cands[1][0] - cands[0][0]) if len(cands) >= 2 else 100.0
                    key = (0 if len(cands) == 1 else 1, -nbrs, -margin, len(cands))
                    if best_key is None or key < best_key:
                        best_key, best_cell, best_cands = key, (r, c), cands
            r, c = best_cell
            for _, pid in best_cands:
                grid[r][c] = pid; rem.remove(pid)
                if dfs(): return True
                rem.add(pid); grid[r][c] = -1
            return False
        return grid if dfs() else None

    def opt_window(grid, coords, max_nodes=12000):
        k = len(coords)
        orig = [grid[r][c] for r, c in coords]
        cset = set(coords)
        eh, ev = [], []
        for r, c in coords:
            if c > 0 and (r, c - 1) not in cset: eh.append(((r, c - 1), (r, c)))
            if c + 1 < C: eh.append(((r, c), (r, c + 1)))
            if r > 0 and (r - 1, c) not in cset: ev.append(((r - 1, c), (r, c)))
            if r + 1 < R: ev.append(((r, c), (r + 1, c)))
        orig_cost = sum(Hcost[grid[a[0]][a[1]]][grid[b[0]][b[1]]] for a, b in eh) + \
                    sum(Vcost[grid[a[0]][a[1]]][grid[b[0]][b[1]]] for a, b in ev)
        min_e = min(
            min((Hcost[a][b] for a in orig for b in range(N) if Hcost[a][b] < INF), default=0.0),
            min((Vcost[a][b] for a in orig for b in range(N) if Vcost[a][b] < INF), default=0.0),
            0.0,
        )
        tot_e = len(eh) + len(ev)
        best_cost = [orig_cost]
        best_assign = orig[:]
        for r, c in coords: grid[r][c] = -1
        rem = set(orig)
        nodes = [0]

        def bt(placed, cur_cost, scored):
            if cur_cost + (tot_e - scored) * min_e >= best_cost[0] - 1e-6: return
            if placed == k:
                best_cost[0] = cur_cost
                best_assign[:] = [grid[r][c] for r, c in coords]
                return
            nodes[0] += 1
            if nodes[0] > max_nodes: return
            bc = bcands = bkey = None
            for r, c in coords:
                if grid[r][c] != -1: continue
                cands = [(cell_cost(grid, r, c, pid), pid) for pid in rem if fits(grid, r, c, pid)]
                if not cands: return
                cands.sort()
                nbrs = (r>0 and grid[r-1][c]!=-1)+(r+1<R and grid[r+1][c]!=-1)+(c>0 and grid[r][c-1]!=-1)+(c+1<C and grid[r][c+1]!=-1)
                key = (len(cands), -nbrs, cands[0][0])
                if bkey is None or key < bkey: bkey, bc, bcands = key, (r, c), cands
            r, c = bc
            ae = (r>0 and grid[r-1][c]!=-1)+(r+1<R and grid[r+1][c]!=-1)+(c>0 and grid[r][c-1]!=-1)+(c+1<C and grid[r][c+1]!=-1)
            for inc, pid in bcands:
                grid[r][c] = pid; rem.remove(pid)
                bt(placed + 1, cur_cost + inc, scored + ae)
                rem.add(pid); grid[r][c] = -1

        bt(0, 0.0, 0)
        for (r, c), pid in zip(coords, best_assign): grid[r][c] = pid
        return best_assign != orig

    def refine(grid):
        for _ in range(20):
            changed = False
            by_sig = {}
            for r in range(R):
                for c in range(C):
                    e = pieces[grid[r][c]]["e"]
                    by_sig.setdefault((e["T"], e["R"], e["B"], e["L"]), []).append((r, c))
            for cells in by_sig.values():
                for i in range(len(cells)):
                    for j in range(i + 1, len(cells)):
                        if opt_window(grid, [cells[i], cells[j]], 200): changed = True
                if 3 <= len(cells) <= 8 and opt_window(grid, cells, 3500): changed = True
            for wh, ww, lim in ((2,2,1500),(2,3,3500),(3,2,3500),(3,3,7000),(3,4,14000),(4,3,14000),(4,4,22000)):
                if wh > R or ww > C: continue
                for r0 in range(R - wh + 1):
                    for c0 in range(C - ww + 1):
                        if opt_window(grid, [(r0+dr, c0+dc) for dr in range(wh) for dc in range(ww)], lim):
                            changed = True
            if R > 2 and C > 2:
                scored = sorted([(cell_cost(grid, r, c, grid[r][c]), (r, c)) for r in range(1, R-1) for c in range(1, C-1)], reverse=True)
                for kw in (6, 9, 12):
                    if len(scored) >= kw and opt_window(grid, [xy for _, xy in scored[:kw]], 20000):
                        changed = True
            if not changed: break
        return grid

    best_grid, best_e = None, INF
    for tr_idx in range(trials):
        g = fill_interior(init_grid, None if tr_idx == 0 else random.Random(400 + tr_idx * 97))
        if g is None: continue
        refine(g)
        e = total_energy(g)
        if e < best_e: best_e, best_grid = e, g

    bb = sum(1 for r in range(R) for c in range(C - 1) if (best_grid[r][c], best_grid[r][c + 1]) in Hbb) + \
         sum(1 for r in range(R - 1) for c in range(C) if (best_grid[r][c], best_grid[r + 1][c]) in Vbb)
    return {
        "grid": best_grid,
        "energy": best_e,
        "best_buddies": bb,
        "total_seams": R * (C - 1) + (R - 1) * C,
        "elapsed_ms": round((time.time() - t0) * 1000),
    }


def render_seamless(w, h, rgb, det, grid):
    cw, ch = round(det["core_w"]), round(det["core_h"])
    R, C, pieces, bg = det["R"], det["C"], det["pieces"], det["bg"]
    ow, oh = cw * C, ch * R
    out = bytearray(ow * oh * 3)
    filled = bytearray(ow * oh)

    def is_bg(r, g, b):
        return abs(r - bg[0]) + abs(g - bg[1]) + abs(b - bg[2]) <= 28

    for r in range(R):
        for c in range(C):
            p = pieces[grid[r][c]]
            sx0, sy0 = round(p["xL"]), round(p["yT"])
            for dy in range(ch):
                yy = r * ch + dy
                sy = max(0, min(h - 1, sy0 + dy))
                for dx in range(cw):
                    xx = c * cw + dx
                    sx = max(0, min(w - 1, sx0 + dx))
                    sp = (sy * w + sx) * 3
                    dp = (yy * ow + xx) * 3
                    rr, gg, bb = rgb[sp], rgb[sp + 1], rgb[sp + 2]
                    out[dp], out[dp + 1], out[dp + 2] = rr, gg, bb
                    if not is_bg(rr, gg, bb):
                        filled[yy * ow + xx] = 1

    margin = round(det["u_tab"] + 3)
    mx0, mx1 = round(cw * 0.22), round(cw * 0.78)
    my0, my1 = round(ch * 0.22), round(ch * 0.78)
    for r in range(R):
        for c in range(C):
            p = pieces[grid[r][c]]
            sx0, sy0 = round(p["xL"]), round(p["yT"])
            boxes = []
            if p["e"]["R"] == 1: boxes.append((cw - 1, my0, cw + margin, my1))
            if p["e"]["L"] == 1: boxes.append((-margin, my0, 1, my1))
            if p["e"]["B"] == 1: boxes.append((mx0, ch - 1, mx1, ch + margin))
            if p["e"]["T"] == 1: boxes.append((mx0, -margin, mx1, 1))
            for dx0, dy0, dx1, dy1 in boxes:
                for dy in range(dy0, dy1 + 1):
                    yy, sy = r * ch + dy, sy0 + dy
                    if not (0 <= yy < oh and 0 <= sy < h): continue
                    for dx in range(dx0, dx1 + 1):
                        xx, sx = c * cw + dx, sx0 + dx
                        if not (0 <= xx < ow and 0 <= sx < w): continue
                        if filled[yy * ow + xx]: continue
                        sp = (sy * w + sx) * 3
                        rr, gg, bb = rgb[sp], rgb[sp + 1], rgb[sp + 2]
                        if not is_bg(rr, gg, bb):
                            dp = (yy * ow + xx) * 3
                            out[dp], out[dp + 1], out[dp + 2] = rr, gg, bb
                            filled[yy * ow + xx] = 1

    for _ in range(3):
        nf = bytearray(filled)
        for y in range(1, oh - 1):
            for x in range(1, ow - 1):
                idx = y * ow + x
                if filled[idx]: continue
                rs = gs = bs = cnt = 0
                for ni in (idx - 1, idx + 1, idx - ow, idx + ow):
                    if filled[ni]:
                        rs += out[ni*3]; gs += out[ni*3+1]; bs += out[ni*3+2]; cnt += 1
                if cnt:
                    out[idx*3] = rs // cnt; out[idx*3+1] = gs // cnt; out[idx*3+2] = bs // cnt
                    nf[idx] = 1
        filled = nf
    return ow, oh, out


def main():
    parser = argparse.ArgumentParser(description="Giải trò chơi Jigsaw Shift từ ảnh chụp màn hình.")
    parser.add_argument("image", help="Đường dẫn tới ảnh mảnh ghép (PNG, JPG, WebP...)")
    parser.add_argument("--out", help="Lưu ảnh hoàn chỉnh sau khi ghép (PNG/JPG/BMP)", default=None)
    parser.add_argument("--trials", type=int, default=3, help="Số lần tối ưu đa khởi tạo (mặc định: 3)")
    args = parser.parse_args()

    w, h, rgb = load_image_rgb(args.image)
    det = detect_jigsaw(w, h, rgb)
    print(f"Phát hiện: {len(det['pieces'])} mảnh ghép (khay {det['tray_rows']}x{det['tray_cols']}) -> lưới đích {det['R']}x{det['C']}")
    print("Đang so khớp cạnh màu CIELAB & tối ưu toàn cục...")

    sol = solve_jigsaw(det, trials=args.trials)
    grid = sol["grid"]
    pieces = det["pieces"]
    print(f"Hoàn thành sau {sol['elapsed_ms']}ms | Khớp {sol['best_buddies']}/{sol['total_seams']} cạnh Best-Buddy | Năng lượng: {sol['energy']:.2f}\n")

    print(f"Bản đồ ghép lưới {det['R']}x{det['C']} (mỗi ô ghi vị trí Khay Hàng-Cột):")
    for r in range(det["R"]):
        row_str = "  ".join(f"K{pieces[grid[r][c]]['tray_r']+1}-{pieces[grid[r][c]]['tray_c']+1:2d}" for c in range(det["C"]))
        print(f"  Hàng {r+1}: {row_str}")

    print(f"\nChuỗi ghép nối ngắn nhất ({len(pieces) - 1} lần ghép, bắt đầu từ góc 1-1):")
    step = 0
    for r in range(det["R"]):
        for c in range(det["C"]):
            step += 1
            p = pieces[grid[r][c]]
            note = "(mảnh neo đầu tiên)" if step == 1 else (
                f"(ghép bên phải ô {r+1}-{c})" if c > 0 else f"(ghép bên dưới ô {r}-{c+1})"
            )
            print(f"  {step:2d}. Khay H{p['tray_r']+1}-C{p['tray_c']+1:<2d} -> Ô {r+1}-{c+1}  {note}")

    if args.out:
        ow, oh, out_rgb = render_seamless(w, h, rgb, det, grid)
        save_rgb_image(args.out, ow, oh, out_rgb)
        print(f"\nĐã lưu ảnh ghép hoàn chỉnh tại: {args.out}")


if __name__ == "__main__":
    main()
