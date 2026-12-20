# -*- coding: utf-8 -*-
"""Generate the BalanceDock app icon (PNG + multi-size ICO) with Pillow."""
from pathlib import Path
import math
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
ASSETS = ROOT / "assets"
ASSETS.mkdir(exist_ok=True)

SIZE = 1024


def lerp(a, b, t):
    return tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3))


def gradient_square(size, c1, c2, c3, radius, inset):
    """Diagonal 3-stop gradient clipped to a rounded rectangle, RGBA."""
    # Build gradient at reduced resolution for speed, then upscale.
    small = 256
    grad = Image.new("RGB", (small, small))
    gp = grad.load()
    for y in range(small):
        for x in range(small):
            t = (x / (small - 1) * 0.52 + y / (small - 1) * 0.48)
            if t < 0.5:
                col = lerp(c1, c2, t / 0.5)
            else:
                col = lerp(c2, c3, (t - 0.5) / 0.5)
            gp[x, y] = col
    grad = grad.resize((size, size), Image.Resampling.BICUBIC)

    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).rounded_rectangle(
        (inset, inset, size - inset, size - inset), radius=radius, fill=255
    )
    out = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    out.paste(grad, (0, 0), mask)
    return out, mask


def rounded_line(draw, points, width, fill):
    """Polyline with round caps and joins."""
    r = width / 2
    for x0, y0 in points:
        draw.ellipse((x0 - r, y0 - r, x0 + r, y0 + r), fill=fill)
    for (x0, y0), (x1, y1) in zip(points, points[1:]):
        draw.line((x0, y0, x1, y1), fill=fill, width=width)


def build():
    # Palette sampled from the desktop wallpaper: deep lake-teal shadows,
    # warm dawn gold and a cold arcane-blue spark.
    bg, mask = gradient_square(
        SIZE,
        (39, 86, 92),     # misty teal
        (17, 52, 61),     # deep lake
        (6, 23, 31),      # midnight shadow
        radius=232,
        inset=54,
    )

    # Warm dawn glow seeping in from the upper-left, like sunlight through fog.
    glow = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse((-190, -320, 760, 520), fill=(255, 204, 128, 150))
    glow = glow.filter(ImageFilter.GaussianBlur(105))
    glow.putalpha(Image.composite(glow.getchannel("A"), Image.new("L", glow.size, 0), mask))
    bg = Image.alpha_composite(bg, glow)

    # A faint arcane-blue mist drifting in from the lower-right.
    mist = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    md = ImageDraw.Draw(mist)
    md.ellipse((540, 500, 1280, 1200), fill=(92, 172, 208, 78))
    mist = mist.filter(ImageFilter.GaussianBlur(125))
    mist.putalpha(Image.composite(mist.getchannel("A"), Image.new("L", mist.size, 0), mask))
    bg = Image.alpha_composite(bg, mist)

    # Subtle bottom-right shade for depth.
    shade = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    sd = ImageDraw.Draw(shade)
    sd.ellipse((470, 600, 1220, 1260), fill=(2, 12, 18, 115))
    shade = shade.filter(ImageFilter.GaussianBlur(130))
    shade.putalpha(Image.composite(shade.getchannel("A"), Image.new("L", shade.size, 0), mask))
    bg = Image.alpha_composite(bg, shade)

    # Inner rim highlight.
    rim = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    rd = ImageDraw.Draw(rim)
    rd.rounded_rectangle((60, 60, SIZE - 60, SIZE - 60), radius=226,
                         outline=(255, 237, 197, 74), width=10)
    bg = Image.alpha_composite(bg, rim)

    # ---- Yen / yuan glyph -------------------------------------------------
    W = 98
    cx = 512
    symbol = Image.new("L", (SIZE, SIZE), 0)
    sd = ImageDraw.Draw(symbol)
    left_arm = (cx, 520)
    right_arm = (cx, 520)
    # Y arms + descending stem.
    rounded_line(sd, [(308, 278), left_arm], W, 255)
    rounded_line(sd, [(716, 278), right_arm], W, 255)
    rounded_line(sd, [(cx, 510), (cx, 792)], W, 255)
    # Two horizontal bars.
    rounded_line(sd, [(338, 590), (686, 590)], W, 255)
    rounded_line(sd, [(338, 682), (686, 682)], W, 255)

    # Soft dark drop shadow under glyph.
    shadow = symbol.filter(ImageFilter.GaussianBlur(26))
    shadow_img = Image.new("RGBA", (SIZE, SIZE), (2, 10, 14, 0))
    shadow_alpha = shadow.point(lambda a: int(a * 0.55))
    shadow_img.putalpha(shadow_alpha)
    shifted = Image.new("L", (SIZE, SIZE), 0)
    shifted.paste(shadow_alpha, (0, 26))
    shadow_img.putalpha(shifted)
    bg = Image.alpha_composite(bg, shadow_img)

    # Warm champagne-to-gold gradient for the glyph.
    white = Image.new("RGB", (SIZE, SIZE))
    wp = white.load()
    for y in range(SIZE):
        t = max(0.0, min(1.0, (y - 230) / 610))
        wp_row = lerp((255, 247, 222), (245, 187, 102), t)
        for x in range(SIZE):
            wp[x, y] = wp_row
    white_rgba = white.convert("RGBA")
    bg = Image.composite(white_rgba, bg, symbol.point(lambda a: a))

    # ---- Sparkle accent ---------------------------------------------------
    sparkle = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    spd = ImageDraw.Draw(sparkle)

    def four_point(cx0, cy0, r_out, r_in, fill):
        pts = []
        for i in range(8):
            ang = -math.pi / 2 + i * math.pi / 4
            r = r_out if i % 2 == 0 else r_in
            pts.append((cx0 + math.cos(ang) * r, cy0 + math.sin(ang) * r))
        spd.polygon(pts, fill=fill)

    four_point(802, 252, 74, 21, (160, 229, 255, 235))
    four_point(876, 344, 26, 8, (126, 203, 250, 180))
    bg = Image.alpha_composite(bg, sparkle)

    # Clip everything back to the rounded square.
    result = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    result.paste(bg, (0, 0), mask)

    icon = result.resize((512, 512), Image.Resampling.LANCZOS)
    icon.save(ASSETS / "icon.png")
    icon.save(
        ASSETS / "icon.ico",
        format="ICO",
        sizes=[(256, 256), (128, 128), (64, 64), (48, 48), (32, 32), (24, 24), (16, 16)],
    )
    print("icon written:", ASSETS / "icon.png", ASSETS / "icon.ico")


if __name__ == "__main__":
    build()
