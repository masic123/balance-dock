"""Build a public README preview from the fictional demo capture.

The desktop background here is generated procedurally (no wallpaper or photo),
and the widget data comes from scripts/qa-custom-source.mjs using fictional
providers and a local mock HTTPS endpoint. No real balance, key, vendor account
or personal wallpaper is used in docs/images/preview.png.
"""
from __future__ import annotations

import argparse
import math
import pathlib

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = pathlib.Path(__file__).resolve().parent.parent
FINAL_W, FINAL_H = 1200, 840
W, H = FINAL_W * 2, FINAL_H * 2


def vertical_palette(stops):
    ys = np.linspace(0.0, 1.0, H)
    arr = np.zeros((H, 3), dtype=np.float32)
    for (p0, c0), (p1, c1) in zip(stops, stops[1:]):
        mask = (ys >= p0) & (ys <= p1)
        t = ((ys[mask] - p0) / max(1e-9, p1 - p0))[:, None]
        arr[mask] = np.array(c0, dtype=np.float32) * (1 - t) + np.array(c1, dtype=np.float32) * t
    return arr


def build_background():
    # A quietly synthetic dusk-harbour scene: deep teal sky, warm low sun,
    # layered ridges and dark water. Entirely drawn from code.
    stops = [
        (0.0, (6, 20, 31)),
        (0.28, (10, 35, 47)),
        (0.49, (28, 66, 77)),
        (0.58, (88, 100, 94)),
        (0.635, (142, 117, 99)),
        (0.675, (50, 78, 83)),
        (0.80, (13, 42, 51)),
        (1.0, (5, 21, 29)),
    ]
    rows = vertical_palette(stops)
    arr = np.repeat(rows[:, None, :], W, axis=1)
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    nx, ny = xx / W, yy / H

    # Warm sun glow (radial, screen-ish additive).
    gx, gy, sx, sy = 0.285, 0.505, 0.19, 0.145
    glow = np.exp(-0.5 * (((nx - gx) / sx) ** 2 + ((ny - gy) / sy) ** 2))
    arr = arr + (glow[:, :, None] ** 1.2) * np.array((160, 95, 46), dtype=np.float32) * 0.82
    # small sun disc with soft edge
    sd = np.sqrt(((nx - gx) * (W / H)) ** 2 + (ny - gy) ** 2)
    disc = np.clip((0.054 - sd) / 0.005, 0, 1)
    arr = arr * (1 - disc[:, :, None] * 0.95) + np.array((255, 206, 150), dtype=np.float32) * (disc[:, :, None] * 0.95)

    # Sparse soft stars in upper sky.
    rng = np.random.default_rng(20261220)
    for _ in range(110):
        cx = int(rng.uniform(0.02, 0.98) * W)
        cy = int(rng.uniform(0.015, 0.47) * H)
        r = float(rng.uniform(0.8, 2.4))
        a = float(rng.uniform(0.18, 0.6))
        rr = int(math.ceil(r * 3))
        y0, y1 = max(0, cy - rr), min(H, cy + rr + 1)
        x0, x1 = max(0, cx - rr), min(W, cx + rr + 1)
        ly, lx = np.mgrid[y0:y1, x0:x1]
        g = np.exp(-((lx - cx) ** 2 + (ly - cy) ** 2) / (2 * (r * 1.3) ** 2)) * a
        arr[y0:y1, x0:x1] += g[:, :, None] * np.array((210, 229, 235), dtype=np.float32)

    sky = Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), 'RGB').convert('RGBA')

    def ridge(points, color, blur=0.0):
        layer = Image.new('RGBA', (W, H), (0, 0, 0, 0))
        d = ImageDraw.Draw(layer)
        poly = [(int(x * W), int(y * H)) for x, y in points] + [(W, H), (0, H)]
        d.polygon(poly, fill=color)
        if blur:
            layer = layer.filter(ImageFilter.GaussianBlur(blur))
        return layer

    far = ridge(
        [(0, .66), (.08, .635), (.16, .652), (.24, .62), (.32, .642), (.40, .615), (.49, .648),
         (.58, .625), (.67, .647), (.76, .612), (.86, .643), (.94, .622), (1, .64)],
        (64, 92, 95, 235), blur=3,
    )
    mid = ridge(
        [(0, .705), (.08, .672), (.15, .686), (.22, .652), (.30, .678), (.37, .668), (.45, .700),
         (.53, .676), (.61, .688), (.70, .652), (.78, .690), (.86, .668), (.94, .693), (1, .68)],
        (24, 61, 70, 247), blur=2,
    )
    near = ridge(
        [(0, .77), (.06, .735), (.13, .752), (.20, .722), (.27, .758), (.35, .741), (.43, .78),
         (.51, .752), (.58, .770), (.66, .736), (.74, .770), (.82, .746), (.90, .768), (1, .742)],
        (11, 38, 48, 252), blur=4,
    )
    sky = Image.alpha_composite(sky, far)
    sky = Image.alpha_composite(sky, mid)
    sky = Image.alpha_composite(sky, near)

    # Soft warm reflection streaks on the water below the sun.
    water = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    wd = ImageDraw.Draw(water)
    for i in range(14):
        y = int((0.70 + i * 0.018) * H)
        half = int((0.035 + i * 0.009) * W)
        cx = int((0.285 + (rng.random() - 0.5) * 0.035) * W)
        alpha = max(8, 44 - i * 2)
        wd.rounded_rectangle((cx - half, y, cx + half, y + 6 + i // 3), radius=4,
                             fill=(230, 172, 122, alpha))
    water = water.filter(ImageFilter.GaussianBlur(7))
    sky = Image.alpha_composite(sky, water)

    # Gentle vignette for contrast.
    vy, vx = np.mgrid[0:H, 0:W].astype(np.float32)
    v = np.sqrt(((vx / W - 0.5) / 0.68) ** 2 + ((vy / H - 0.48) / 0.75) ** 2)
    factor = np.clip(1.06 - np.clip(v - 0.55, 0, 1) * 0.55, 0.55, 1.08)
    rgb = np.asarray(sky.convert('RGB'), dtype=np.float32) * factor[:, :, None]
    sky = Image.fromarray(np.clip(rgb, 0, 255).astype(np.uint8), 'RGB').convert('RGBA')
    return sky.resize((FINAL_W, FINAL_H), Image.Resampling.LANCZOS)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--raw', default=str(ROOT / 'output' / 'demo-main-raw.png'))
    ap.add_argument('--out', default=str(ROOT / 'docs' / 'images' / 'preview.png'))
    args = ap.parse_args()
    raw = Image.open(args.raw).convert('RGBA')
    bg = build_background()
    x = (FINAL_W - raw.width) // 2
    y = (FINAL_H - raw.height) // 2

    # Soft drop shadow, then alpha-composite the real transparent widget render.
    alpha = raw.getchannel('A')
    shadow = Image.new('RGBA', (FINAL_W, FINAL_H), (0, 0, 0, 0))
    sh_mask = alpha.point(lambda a: int(a * 0.52))
    sh_color = Image.new('RGBA', raw.size, (0, 0, 0, 255))
    sh_color.putalpha(sh_mask.filter(ImageFilter.GaussianBlur(18)))
    shadow.alpha_composite(sh_color, (x + 8, y + 22))
    out = Image.alpha_composite(bg, shadow)
    out.alpha_composite(raw, (x, y))

    out_path = pathlib.Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out.convert('RGB').save(out_path, 'PNG', optimize=True)
    print('wrote', out_path, out.size)


if __name__ == '__main__':
    main()
