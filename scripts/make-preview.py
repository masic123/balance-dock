# -*- coding: utf-8 -*-
"""Compose raw transparent widget captures over the user's desktop wallpaper.

Usage:
  python scripts/make-preview.py [wallpaper.jpg]
Outputs preview-main.png, preview-settings.png and desktop-preview.png in output/.
"""
from pathlib import Path
import os
import sys
import json
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "output"
OUT.mkdir(exist_ok=True)


def find_wallpaper():
    if len(sys.argv) > 1 and Path(sys.argv[1]).is_file():
        return Path(sys.argv[1])
    themes = Path(os.environ.get("APPDATA", "")) / "Microsoft" / "Windows" / "Themes"
    forced = themes / "WallpaperEngineOverride.jpg"
    if forced.is_file():
        return forced
    import winreg
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Control Panel\Desktop") as key:
            value, _ = winreg.QueryValueEx(key, "WallPaper")
            p = Path(value)
            if p.is_file():
                return p
    except OSError:
        pass
    return None


def alpha_composite_at(base, overlay, x, y):
    """alpha_composite a smaller RGBA overlay at integer position (with clipping)."""
    layer = Image.new("RGBA", base.size, (0, 0, 0, 0))
    layer.paste(overlay, (x, y), overlay)
    return Image.alpha_composite(base, layer)


def main():
    wp_path = find_wallpaper()
    if wp_path is None:
        raise SystemExit("wallpaper not found; pass path as first argument")
    wp = Image.open(wp_path).convert("RGBA")
    W, H = wp.size

    main_raw = Image.open(OUT / "main-dawn-raw.png").convert("RGBA")
    settings_raw = Image.open(OUT / "settings-dawn-raw.png").convert("RGBA")
    window_width = 380  # DIP — the window is exactly the visible rounded card
    scale = main_raw.width / float(window_width)

    # The widget's default position: top-right of the primary display work area.
    # Prefer the real saved window position so the preview reflects the user's
    # current desktop arrangement; fall back to the default top-right spot.
    logical_wa_w = W / scale
    x_dip = round(logical_wa_w - window_width - 24)
    y_dip = 24
    try:
        settings_path = Path(os.environ.get("APPDATA", "")) / "BalanceDock" / "settings.json"
        saved = json.loads(settings_path.read_text(encoding="utf-8")).get("windowPos")
        if saved and isinstance(saved.get("x"), (int, float)) and isinstance(saved.get("y"), (int, float)):
            x_dip, y_dip = saved["x"], saved["y"]
    except Exception:
        pass
    px = round(x_dip * scale)
    py = round(y_dip * scale)
    px = max(0, min(px, W - main_raw.width))
    py = max(0, min(py, H - main_raw.height))

    # Full desktop preview.
    full = alpha_composite_at(wp.copy(), main_raw, px, py)
    full.convert("RGB").save(OUT / "desktop-preview.png", optimize=True)

    # Tight crops around the widget, with some wallpaper breathing room.
    margin = 46
    for name, raw in (("main", main_raw), ("settings", settings_raw)):
        left = max(0, px - margin)
        top = max(0, py - margin)
        right = min(W, px + raw.width + margin)
        bottom = min(H, py + raw.height + margin)
        crop = wp.crop((left, top, right, bottom)).copy()
        crop.alpha_composite(raw, (px - left, py - top))
        crop.convert("RGB").save(OUT / f"preview-{name}.png", optimize=True)
        print("wrote", OUT / f"preview-{name}.png", crop.size)

    # A scaled-down full desktop for convenient inline viewing.
    small = full.convert("RGB").resize((1600, 1000), Image.Resampling.LANCZOS)
    small.save(OUT / "desktop-preview-1600.png", optimize=True)
    print("wrote", OUT / "desktop-preview.png", full.size)


if __name__ == "__main__":
    main()
