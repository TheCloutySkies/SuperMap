#!/usr/bin/env python3
"""
Build the app's brand assets from two sources:

  1. design/thielbot-logo-source.jpg -> a transparent ThielBot logo, with only
     the black outside the triangle removed so the logo keeps its own dark
     bands. Outputs public/thielbot-logo.png and the ThielBotLogo asset set.
  2. A drawn GP + globe mark in the app's charcoal and Apple blue. Outputs the
     in-app mark, favicons, touch icon, AppIcon and the GPMark asset set.

Run from the SuperMap folder: python3 scripts/prepare-brand-assets.py
"""
from collections import deque
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parent.parent
PUBLIC = ROOT / "public"
ASSETS = ROOT / "ios" / "App" / "App" / "Assets.xcassets"
DESIGN = ROOT / "design"
FONT = "/System/Library/Fonts/Supplemental/Arial Black.ttf"

CHARCOAL = (13, 16, 19)
BLUE = (10, 132, 255)
BLUE_DEEP = (10, 90, 214)


def write_imageset(name, sizes):
    folder = ASSETS / f"{name}.imageset"
    folder.mkdir(parents=True, exist_ok=True)
    images = []
    for scale, (filename, size) in enumerate(sizes, start=1):
        images.append({
            "idiom": "universal",
            "scale": f"{scale}x",
            "filename": filename,
        })
    payload = '{\n  "images" : [\n' + ",\n".join(
        "    {\n"
        f'      "filename" : "{row["filename"]}",\n'
        '      "idiom" : "universal",\n'
        f'      "scale" : "{row["scale"]}"\n'
        "    }"
        for row in images
    ) + "\n  ],\n  \"info\" : {\n    \"author\" : \"xcode\",\n    \"version\" : 1\n  }\n}\n"
    (folder / "Contents.json").write_text(payload)
    return folder


def prepare_thielbot_logo():
    source = DESIGN / "thielbot-logo-source.jpg"
    if not source.exists():
        raise SystemExit(f"Missing {source}")
    image = Image.open(source).convert("RGB")
    arr = np.array(image)
    height, width = arr.shape[:2]
    bright = arr.max(axis=2)

    # The triangle silhouette is read row by row from its green ink, so the
    # black bands inside the triangle stay part of the logo. Only the black
    # outside that silhouette is removed.
    ink = bright > 55
    rows = np.where(ink.any(axis=1))[0]
    if len(rows) == 0:
        raise SystemExit("The ThielBot logo came out empty.")
    top, bottom = int(rows.min()), int(rows.max())
    lefts = np.full(height, np.nan, dtype=np.float32)
    rights = np.full(height, np.nan, dtype=np.float32)
    for y in range(top, bottom + 1):
        xs = np.where(ink[y])[0]
        if len(xs):
            lefts[y] = xs.min()
            rights[y] = xs.max()
    index = np.arange(height)
    known = ~np.isnan(lefts)
    lefts = np.interp(index, index[known], lefts[known]).astype(np.float32)
    rights = np.interp(index, index[known], rights[known]).astype(np.float32)

    def median_smooth(values, window=41):
        half = window // 2
        padded = np.pad(values, (half, half), mode="edge")
        windows = np.lib.stride_tricks.sliding_window_view(padded, window)
        return np.median(windows, axis=1)

    lefts = median_smooth(lefts)
    rights = median_smooth(rights)
    # The logo is a cone: its sides move steadily outward as the rows go down.
    lefts = np.minimum.accumulate(lefts)
    rights = np.maximum.accumulate(rights)

    alpha = np.zeros((height, width), dtype=np.uint8)
    for y in range(max(0, top - 2), min(height, bottom + 3)):
        left = max(0, int(np.floor(lefts[y])) - 2)
        right = min(width - 1, int(np.ceil(rights[y])) + 2)
        alpha[y, left:right + 1] = 255
    alpha_img = Image.fromarray(alpha, mode="L").filter(ImageFilter.GaussianBlur(0.8))
    alpha_arr = np.array(alpha_img)
    ys, xs = np.where(alpha_arr > 12)
    pad = int(max(width, height) * 0.012)
    left, right = max(0, xs.min() - pad), min(width, xs.max() + pad)
    top_c, bottom_c = max(0, ys.min() - pad), min(height, ys.max() + pad)

    rgba = np.dstack([arr, alpha_arr]).astype(np.uint8)
    trimmed = Image.fromarray(rgba, mode="RGBA").crop((left, top_c, right + 1, bottom_c + 1))
    data = np.array(trimmed)
    data[data[:, :, 3] == 0, 0:3] = 0
    rgba_image = Image.fromarray(data, mode="RGBA")

    PUBLIC.mkdir(exist_ok=True)
    for name, size in [("thielbot-logo.png", 512), ("thielbot-logo-1024.png", 1024)]:
        out = rgba_image.copy()
        out.thumbnail((size, size), Image.LANCZOS)
        out.save(PUBLIC / name)

    folder = write_imageset("ThielBotLogo", [
        ("thielbot-logo@1x.png", 160),
        ("thielbot-logo@2x.png", 320),
        ("thielbot-logo@3x.png", 480),
    ])
    for filename, size in [
        ("thielbot-logo@1x.png", 160),
        ("thielbot-logo@2x.png", 320),
        ("thielbot-logo@3x.png", 480),
    ]:
        out = rgba_image.copy()
        out.thumbnail((size, size), Image.LANCZOS)
        out.save(folder / filename)
    print("ThielBot logo", rgba_image.size, "-> public/thielbot-logo.png, ThielBotLogo.imageset")


def globe_layer(size, radius_ratio=0.36):
    """The blue globe with white meridians, at size x size transparent."""
    side = int(round(size * radius_ratio * 2))
    pad = 8
    box = side + pad * 2
    canvas = Image.new("RGBA", (box, box), (0, 0, 0, 0))
    yy, xx = np.mgrid[0:box, 0:box].astype(np.float32)
    cx = cy = (box - 1) / 2.0
    r = side / 2.0
    dist = np.sqrt((xx - cx) ** 2 + (yy - cy) ** 2)
    inside = dist <= r
    # A soft diagonal gradient from bright Apple blue to the deeper blue.
    t = ((xx - cx) + (yy - cy)) / (r * 2.4) * 0.5 + 0.5
    t = np.clip(t, 0, 1)
    rgb = np.zeros((box, box, 4), dtype=np.float32)
    for c in range(3):
        rgb[:, :, c] = BLUE[c] * (1 - t) + BLUE_DEEP[c] * t
    rgb[:, :, 3] = np.where(inside, 255, 0)
    globe = Image.fromarray(rgb.astype(np.uint8), mode="RGBA")

    lines = Image.new("RGBA", (box, box), (0, 0, 0, 0))
    draw = ImageDraw.Draw(lines)
    cx_i = cy_i = box / 2.0
    for k in [-0.62, -0.32, 0.0, 0.32, 0.62]:
        half = r * (1 - k * k) ** 0.5
        y = cy_i + k * r
        height = max(2.0, r * 0.07)
        draw.ellipse([cx_i - half, y - height, cx_i + half, y + height], outline=(255, 255, 255, 96), width=max(2, int(r * 0.035)))
    for k in [0.32, 0.68]:
        width = r * k
        draw.ellipse([cx_i - width, cy_i - r, cx_i + width, cy_i + r], outline=(255, 255, 255, 96), width=max(2, int(r * 0.035)))
    ring = max(3, int(r * 0.075))
    draw.ellipse([cx_i - r, cy_i - r, cx_i + r, cy_i + r], outline=(255, 255, 255, 210), width=ring)
    globe = Image.alpha_composite(globe, lines)
    canvas.alpha_composite(globe, (pad, pad))
    return canvas


def draw_mark(size, with_background=False):
    ss = size * 2 if size <= 1024 else size
    ss = max(ss, size)
    if with_background:
        canvas = Image.new("RGBA", (ss, ss), CHARCOAL + (255,))
        # A quiet blue glow behind the globe, so the icon has depth.
        glow = Image.new("RGBA", (ss, ss), (0, 0, 0, 0))
        gd = ImageDraw.Draw(glow)
        rad = int(ss * 0.46)
        for step in range(12, 0, -1):
            rr = int(rad * step / 12)
            alpha = int(10 + (12 - step) * 2.2)
            gd.ellipse([ss / 2 - rr, ss / 2 - rr, ss / 2 + rr, ss / 2 + rr], fill=BLUE + (alpha,))
        glow = glow.filter(ImageFilter.GaussianBlur(ss * 0.03))
        canvas = Image.alpha_composite(canvas, glow)
    else:
        canvas = Image.new("RGBA", (ss, ss), (0, 0, 0, 0))

    radius_ratio = 0.34 if with_background else 0.36
    globe = globe_layer(ss, radius_ratio)
    canvas.alpha_composite(globe, ((ss - globe.width) // 2, (ss - globe.height) // 2))

    font = ImageFont.truetype(FONT, int(ss * (0.44 if with_background else 0.47)))
    draw = ImageDraw.Draw(canvas)
    cx = cy = ss / 2.0
    stroke = max(2, int(ss * 0.012))
    # A dark edge and a slight drop keep the white letters clear of the globe.
    draw.text((cx + ss * 0.008, cy + ss * 0.018), "GP", font=font, fill=(4, 8, 12, 170), anchor="mm", stroke_width=stroke, stroke_fill=(4, 8, 12, 170))
    draw.text((cx, cy - ss * 0.005), "GP", font=font, fill=(255, 255, 255, 255), anchor="mm", stroke_width=stroke, stroke_fill=(8, 24, 44, 220))
    return canvas.resize((size, size), Image.LANCZOS)


def write_svg():
    svg = f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" role="img" aria-label="Good Palantir">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#34a3ff"/>
      <stop offset="0.55" stop-color="rgb{BLUE}"/>
      <stop offset="1" stop-color="rgb{BLUE_DEEP}"/>
    </linearGradient>
  </defs>
  <circle cx="256" cy="256" r="176" fill="url(#g)"/>
  <g fill="none" stroke="#fff" stroke-opacity=".38" stroke-width="6">
    <ellipse cx="256" cy="256" rx="176" ry="24"/>
    <ellipse cx="256" cy="256" rx="176" ry="62"/>
    <ellipse cx="256" cy="206" rx="140" ry="22"/>
    <ellipse cx="256" cy="306" rx="140" ry="22"/>
    <ellipse cx="256" cy="256" rx="60" ry="176"/>
    <ellipse cx="256" cy="256" rx="118" ry="176"/>
  </g>
  <circle cx="256" cy="256" r="176" fill="none" stroke="#fff" stroke-opacity=".82" stroke-width="12"/>
  <text x="256" y="268" text-anchor="middle" dominant-baseline="middle"
        font-family="Arial Black, Arial, Helvetica, sans-serif" font-weight="900" font-size="228"
        fill="#fff" stroke="#08182c" stroke-width="7" paint-order="stroke">GP</text>
</svg>
'''
    (PUBLIC / "gp-globe.svg").write_text(svg)


def prepare_gp_logo():
    PUBLIC.mkdir(exist_ok=True)
    transparent = draw_mark(1024, with_background=False)
    opaque = draw_mark(1024, with_background=True)

    transparent.resize((512, 512), Image.LANCZOS).save(PUBLIC / "gp-globe.png")
    transparent.save(PUBLIC / "gp-globe-1024.png")
    opaque.convert("RGB").save(PUBLIC / "apple-touch-icon.png")
    opaque.resize((180, 180), Image.LANCZOS).convert("RGB").save(PUBLIC / "apple-touch-icon.png")
    opaque.resize((32, 32), Image.LANCZOS).convert("RGB").save(PUBLIC / "favicon-32.png")
    opaque.resize((16, 16), Image.LANCZOS).convert("RGB").save(PUBLIC / "favicon-16.png")
    write_svg()

    icon_dir = ASSETS / "AppIcon.appiconset"
    icon_dir.mkdir(parents=True, exist_ok=True)
    opaque.resize((1024, 1024), Image.LANCZOS).convert("RGB").save(icon_dir / "AppIcon-512@2x.png")

    folder = write_imageset("GPMark", [
        ("gp-mark@1x.png", 96),
        ("gp-mark@2x.png", 192),
        ("gp-mark@3x.png", 288),
    ])
    for filename, size in [
        ("gp-mark@1x.png", 96),
        ("gp-mark@2x.png", 192),
        ("gp-mark@3x.png", 288),
    ]:
        transparent.resize((size, size), Image.LANCZOS).save(folder / filename)
    print("GP + globe logo -> public/gp-globe.png, gp-globe.svg, favicons, AppIcon, GPMark.imageset")


if __name__ == "__main__":
    prepare_thielbot_logo()
    prepare_gp_logo()
