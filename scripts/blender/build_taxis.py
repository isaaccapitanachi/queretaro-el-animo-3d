"""
Build both Querétaro taxi hero models for Querétaro en 3D (PS1 / soft-nostalgia aesthetic):
  - public/models/taxi_amarillo.glb  (Classic yellow taxi — Versa/Tiida/Tsuru inspired)
  - public/models/qrotaxi_azul.glb   (Modern QroTaxi blanco con azul + yellow wave trim)

Run headless with Blender 4.5 LTS:
  /Applications/Blender.app/Contents/MacOS/Blender --background --python scripts/blender/build_taxis.py

Optional env var:
  TAXI_PREVIEW_DIR=/abs/path/to/output_previews
"""

import math
import os

import bmesh
import bpy
import numpy as np
from mathutils import Vector

# ---------------------------------------------------------------------------
# Paths
# ---------------------------------------------------------------------------
SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))
OUT_MODELS_DIR = os.path.join(REPO_ROOT, "public", "models")
PREVIEW_DIR = os.environ.get(
    "TAXI_PREVIEW_DIR",
    "/Users/user/.gemini/antigravity/brain/acd060c9-d0a1-41f3-9dc0-199798f6ac39",
)

os.makedirs(OUT_MODELS_DIR, exist_ok=True)
os.makedirs(PREVIEW_DIR, exist_ok=True)

# ---------------------------------------------------------------------------
# Crisp 5x7 / 3x5 bitmap fonts for PS1-authentic decals (pure numpy)
# ---------------------------------------------------------------------------
FONT_5X7 = {
    "T": ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
    "A": ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
    "X": ["10001", "10001", "01010", "00100", "01010", "10001", "10001"],
    "I": ["11111", "00100", "00100", "00100", "00100", "00100", "11111"],
    "Q": ["01110", "10001", "10001", "10001", "10101", "10010", "01101"],
    "R": ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
    "O": ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
    "Z": ["11111", "00001", "00010", "00100", "01000", "10000", "11111"],
    "G": ["01110", "10001", "10000", "10111", "10001", "10001", "01110"],
    "H": ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
    "E": ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
    "U": ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
    "S": ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
    "N": ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
    "D": ["11110", "10001", "10001", "10001", "10001", "10001", "11110"],
    "0": ["01110", "10011", "10101", "10101", "11001", "10001", "01110"],
    "1": ["00100", "01100", "00100", "00100", "00100", "00100", "01110"],
    "2": ["01110", "10001", "00001", "00110", "01000", "10000", "11111"],
    "3": ["11110", "00001", "00001", "01110", "00001", "00001", "11110"],
    "4": ["00010", "00110", "01010", "10010", "11111", "00010", "00010"],
    "5": ["11111", "10000", "11110", "00001", "00001", "10001", "01110"],
    "6": ["01110", "10000", "11110", "10001", "10001", "10001", "01110"],
    "7": ["11111", "00001", "00010", "00100", "01000", "01000", "01000"],
    "8": ["01110", "10001", "10001", "01110", "10001", "10001", "01110"],
    "9": ["01110", "10001", "10001", "01111", "00001", "00010", "01100"],
    "-": ["00000", "00000", "00000", "01110", "00000", "00000", "00000"],
    ".": ["00000", "00000", "00000", "00000", "00000", "01100", "01100"],
    ",": ["00000", "00000", "00000", "00000", "00100", "00100", "01000"],
    " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
    "a": ["00000", "00000", "01110", "00001", "01111", "10001", "01111"],
    "x": ["00000", "00000", "10001", "01010", "00100", "01010", "10001"],
    "i": ["00100", "00000", "01100", "00100", "00100", "00100", "01110"],
}

FONT_3X5 = {
    "T": ["111", "010", "010", "010", "010"],
    "A": ["010", "101", "111", "101", "101"],
    "X": ["101", "101", "010", "101", "101"],
    "I": ["111", "010", "010", "010", "111"],
    "Q": ["111", "101", "101", "111", "001"],
    "R": ["110", "101", "110", "101", "101"],
    "O": ["111", "101", "101", "101", "111"],
    "S": ["111", "100", "111", "001", "111"],
    "N": ["101", "111", "111", "101", "101"],
    "G": ["111", "100", "101", "101", "111"],
    "D": ["110", "101", "101", "101", "110"],
    "E": ["111", "100", "110", "100", "111"],
    "U": ["101", "101", "101", "101", "111"],
    "H": ["101", "101", "111", "101", "101"],
    "Z": ["111", "001", "010", "100", "111"],
    "0": ["111", "101", "101", "101", "111"],
    "1": ["010", "110", "010", "010", "111"],
    "2": ["111", "001", "111", "100", "111"],
    "4": ["101", "101", "111", "001", "001"],
    "6": ["111", "100", "111", "101", "111"],
    "7": ["111", "001", "010", "010", "010"],
    "-": ["000", "000", "111", "000", "000"],
    ".": ["000", "000", "000", "000", "010"],
    " ": ["000", "000", "000", "000", "000"],
}


def hex_rgba(h, a=255):
    h = h.lstrip("#")
    return np.array(
        [int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16), a], dtype=np.uint8
    )


def draw_rect(img, x0, y0, x1, y1, color):
    h, w, _ = img.shape
    ix0, ix1 = max(0, int(x0)), min(w, int(x1))
    iy0, iy1 = max(0, int(y0)), min(h, int(y1))
    if ix1 > ix0 and iy1 > iy0:
        img[iy0:iy1, ix0:ix1] = color


def draw_text(img, text, x, y, color, sx=2, sy=2, spacing=1, bold=False):
    cx = int(x)
    for ch in text:
        glyph = FONT_5X7.get(ch, FONT_5X7.get(ch.upper(), FONT_5X7[" "]))
        for gy, row in enumerate(glyph):
            for gx, bit in enumerate(row):
                if bit == "1":
                    px = cx + gx * sx
                    py = int(y) + gy * sy
                    extra = 1 if bold else 0
                    draw_rect(img, px, py, px + sx + extra, py + sy, color)
        cx += (5 + spacing) * sx


def draw_text_compact(img, text, x, y, color, sx=1, sy=1, spacing=1):
    cx = int(x)
    for ch in text:
        glyph = FONT_3X5.get(ch.upper(), FONT_3X5[" "])
        for gy, row in enumerate(glyph):
            for gx, bit in enumerate(row):
                if bit == "1":
                    draw_rect(img, cx + gx * sx, int(y) + gy * sy, cx + (gx + 1) * sx, int(y) + (gy + 1) * sy, color)
        cx += (3 + spacing) * sx


def draw_checker(img, x0, y0, x1, y1, cell, c1, c2, rows=2):
    ix0, ix1 = int(x0), int(x1)
    iy0 = int(y0)
    for r in range(rows):
        y = iy0 + r * cell
        if y >= y1:
            break
        col = 0
        x = ix0
        while x < ix1:
            c = c1 if (r + col) % 2 == 0 else c2
            draw_rect(img, x, y, min(ix1, x + cell), min(int(y1), y + cell), c)
            x += cell
            col += 1


def draw_circle_ring(img, cx, cy, r_in, r_out, color, y_min=None, y_max=None, x_min=None, x_max=None):
    h, w, _ = img.shape
    yy, xx = np.ogrid[:h, :w]
    d2 = (xx - cx) ** 2 + (yy - cy) ** 2
    mask = (d2 >= r_in ** 2) & (d2 <= r_out ** 2)
    if y_min is not None:
        mask &= yy >= y_min
    if y_max is not None:
        mask &= yy < y_max
    if x_min is not None:
        mask &= xx >= x_min
    if x_max is not None:
        mask &= xx < x_max
    img[mask] = color


def draw_qro_logo(img, x, y, scale=2.0, include_taxi=True, taxi_color=None, ring_bg=None):
    """Draw signature Querétaro colorful 'qro' swirl logo + optional 'Taxi'."""
    cyan = hex_rgba("#1B9AD6")
    teal = hex_rgba("#24B596")
    pink = hex_rgba("#E62E8A")
    dark = hex_rgba("#1D2228") if taxi_color is None else taxi_color
    inner_bg = hex_rgba("#F2F5F8") if ring_bg is None else ring_bg

    r_out = 4.2 * scale
    r_mid = 2.4 * scale
    cy = y + 4.4 * scale

    # 'q' unmistakable lowercase 'q' with cyan ring + clear descending right stem below baseline!
    qx = x + 4.5 * scale
    draw_circle_ring(img, qx, cy, r_mid * 0.56, r_out, cyan)
    draw_circle_ring(img, qx, cy, 0, r_mid * 0.56, inner_bg)
    # Crisp vertical stem on the right edge descending clearly BELOW the o/r baseline!
    stem_x0 = int(round(qx + r_out - max(2.0, scale * 1.45)))
    stem_x1 = int(round(qx + r_out + max(0.5, scale * 0.35)))
    stem_y0 = int(round(cy - r_out * 0.45))
    stem_y1 = int(round(cy + r_out + max(2.5, scale * 2.1)))
    draw_rect(img, stem_x0, stem_y0, stem_x1, stem_y1, cyan)
    # Subtle slanted Querétaro swirl hook at bottom of descender
    draw_rect(img, stem_x0 + 1, stem_y1 - max(1, int(scale * 0.9)), stem_x1 + max(1, int(scale * 0.9)), stem_y1, cyan)

    # 'r' playful open curve in teal
    rx = x + 12.2 * scale
    draw_circle_ring(img, rx + 1.0 * scale, cy + 0.1 * scale, r_mid * 0.52, r_out * 0.88, teal, y_max=cy + 0.7 * scale)
    draw_rect(img, rx - 2.3 * scale, cy - 3.6 * scale, rx - 0.5 * scale, cy + 3.8 * scale, teal)

    # 'o' ring in vibrant magenta/pink
    ox = x + 20.3 * scale
    draw_circle_ring(img, ox, cy, r_mid * 0.54, r_out * 0.90, pink)

    if include_taxi:
        tx = x + 26.8 * scale
        ty = y + 1.2 * scale
        sx = max(1, int(round(scale * 0.88)))
        sy = max(1, int(round(scale * 1.02)))
        draw_text(img, "Taxi", tx, ty, dark, sx=sx, sy=sy, spacing=1, bold=False)


def add_ps1_weathering(img, seed=42, strength=6, y_min=0, y_max=None):
    h, w, _ = img.shape
    if y_max is None:
        y_max = h
    rng = np.random.default_rng(seed)
    noise = rng.integers(-strength, strength + 1, size=(y_max - y_min, w, 1), dtype=np.int16)
    rgb = img[y_min:y_max, :, :3].astype(np.int16) + noise
    img[y_min:y_max, :, :3] = np.clip(rgb, 0, 255).astype(np.uint8)


def np_to_blender_image(name, arr_topdown):
    h, w, _ = arr_topdown.shape
    if name in bpy.data.images:
        bpy.data.images.remove(bpy.data.images[name])
    img = bpy.data.images.new(name=name, width=w, height=h, alpha=True)
    flipped = np.flipud(arr_topdown).astype(np.float32) / 255.0
    img.pixels.foreach_set(flipped.ravel())
    img.pack()
    return img


def save_png(arr_topdown, path):
    h, w, _ = arr_topdown.shape
    img = bpy.data.images.new("_tmp_save", width=w, height=h, alpha=True)
    flipped = np.flipud(arr_topdown).astype(np.float32) / 255.0
    img.pixels.foreach_set(flipped.ravel())
    img.filepath_raw = path
    img.file_format = "PNG"
    img.save()
    bpy.data.images.remove(img)


# ---------------------------------------------------------------------------
# Clean 256 x 256 Atlas Layout (ZERO bleed, dedicated HOOD & SOLID patches!)
# ---------------------------------------------------------------------------
ATLAS_W = 256
ATLAS_H = 256

RECT_SIDE_L = (2, 2, 254, 74)        # 252x72 Left side (-X): front +Y on LEFT
RECT_SIDE_R = (2, 78, 254, 150)      # 252x72 Right side (+X): rear -Y on LEFT
RECT_HOOD   = (2, 154, 126, 206)     # 124x52 Dedicated Hood (full crisp res!)
RECT_ROOF   = (2, 210, 62, 254)      # 60x44 Roof top
RECT_TRUNK  = (66, 210, 126, 254)    # 60x44 Trunk top
RECT_FRONT  = (130, 154, 192, 196)   # 62x42 Front bumper fascia
RECT_REAR   = (196, 154, 254, 196)   # 58x42 Rear bumper fascia
RECT_PLATE  = (130, 200, 194, 232)   # 64x32 License plate
RECT_SIGN   = (198, 200, 254, 232)   # 56x32 Roof TAXI sign front/rear
RECT_YELLOW = (130, 236, 160, 254)   # 30x18 Pure solid taxi yellow (mirrors!)
RECT_SIGN_SIDE = (198, 236, 254, 254)  # 56x18 Solid glowing sign cap/sides (no backwards text!)


def px_to_uv(px, py):
    return (px / ATLAS_W, 1.0 - py / ATLAS_H)


def lerp(a, b, t):
    return a + (b - a) * t


def paint_side_amarillo(img, rect, front_on_left=True):
    x0, y0, x1, y1 = rect
    w = x1 - x0
    yellow = hex_rgba("#F5C718")
    yellow_lo = hex_rgba("#D8AA0E")
    yellow_hi = hex_rgba("#FFE155")
    black = hex_rgba("#1A1C20")
    red_accent = hex_rgba("#C83024")
    blue_accent = hex_rgba("#1B6DA8")

    draw_rect(img, x0, y0, x1, y1, yellow)
    draw_rect(img, x0, y0, x1, y0 + 9, yellow_hi)
    draw_rect(img, x0, y1 - 10, x1, y1, yellow_lo)

    # Checker beltline stripe (2 crisp rows right below windows!)
    checker_y = y0 + 18
    draw_checker(img, x0, checker_y, x1, checker_y + 8, 4, black, yellow, rows=2)

    # Door seam hairlines
    for frac in (0.28, 0.51, 0.73):
        sx = x0 + int(w * frac)
        draw_rect(img, sx, y0 + 15, sx + 1, y1 - 10, hex_rgba("#A27E0C"))

    # Lower molding line strictly BELOW the door text!
    draw_rect(img, x0 + int(w * 0.28), y1 - 15, x0 + int(w * 0.73), y1 - 12, black)

    # Text reading L->R on BOTH sides!
    if front_on_left:
        door_x = x0 + int(w * 0.31)
        code_x = x0 + int(w * 0.56)
        badge_x = x0 + int(w * 0.87)
    else:
        door_x = x0 + int(w * 0.53)
        code_x = x0 + int(w * 0.30)
        badge_x = x0 + int(w * 0.08)

    # Crisp bold "TAXI" cleanly inside front door panel
    draw_text(img, "TAXI", door_x, checker_y + 12, black, sx=2, sy=2, spacing=1, bold=True)
    # Compact city text clearly ABOVE molding line!
    draw_text_compact(img, "SGO. QRO.", door_x + 3, checker_y + 29, black, sx=1, sy=1, spacing=1)

    # Classic TZ-14 unit number safely between wheel arch and seam!
    draw_text(img, "TZ-14", code_x, checker_y + 12, black, sx=1, sy=2, spacing=0, bold=True)

    # Tiny Querétaro seal on rear quarter panel
    draw_rect(img, badge_x, checker_y + 14, badge_x + 10, checker_y + 22, blue_accent)
    draw_rect(img, badge_x + 5, checker_y + 14, badge_x + 10, checker_y + 22, red_accent)


def generate_atlas_amarillo():
    img = np.zeros((ATLAS_H, ATLAS_W, 4), dtype=np.uint8)
    yellow = hex_rgba("#F5C718")
    yellow_lo = hex_rgba("#D8AA0E")
    black = hex_rgba("#1A1C20")
    white = hex_rgba("#F4F6F8")
    blue_plate = hex_rgba("#184E8A")
    red_plate = hex_rgba("#D94A2B")
    chrome = hex_rgba("#D2D8DE")
    dark_grey = hex_rgba("#2B3036")

    img[:, :] = yellow
    paint_side_amarillo(img, RECT_SIDE_L, front_on_left=True)
    paint_side_amarillo(img, RECT_SIDE_R, front_on_left=False)

    # Dedicated HOOD rect: front bumper edge at TOP (y0), windshield cowl at BOTTOM (y1)
    hx0, hy0, hx1, hy1 = RECT_HOOD
    hw, hh = hx1 - hx0, hy1 - hy0
    draw_rect(img, hx0, hy0, hx1, hy1, yellow)
    # Subtle hood crown crease lines
    draw_rect(img, hx0 + 14, hy0 + 4, hx0 + 16, hy1 - 4, yellow_lo)
    draw_rect(img, hx1 - 16, hy0 + 4, hx1 - 14, hy1 - 4, yellow_lo)
    # Checker stripe cleanly across the front edge of the hood (compact rows so never stretched!)
    draw_checker(img, hx0, hy0 + 5, hx1, hy0 + 11, 3, black, yellow, rows=2)
    # Bold black "TAXI" readable from IN FRONT of the car (rotated 180° in hood UV space)
    stamp = np.zeros((28, 100, 4), dtype=np.uint8)
    stamp[:, :] = yellow
    draw_text(stamp, "TAXI", 12, 3, black, sx=3, sy=3, spacing=2, bold=True)
    stamp = np.flipud(np.fliplr(stamp))
    sx_pos = hx0 + (hw - 100) // 2
    sy_pos = hy0 + 15
    img[sy_pos:sy_pos + 28, sx_pos:sx_pos + 100] = stamp

    # Roof & Trunk (clean subtle yellow shading — checker stays on hood lip & sides!)
    draw_rect(img, *RECT_ROOF, yellow)
    draw_rect(img, *RECT_TRUNK, yellow)

    # Front fascia
    fx0, fy0, fx1, fy1 = RECT_FRONT
    draw_rect(img, fx0, fy0, fx1, fy1, yellow)
    draw_checker(img, fx0, fy0 + 2, fx1, fy0 + 8, 3, black, yellow, rows=2)
    draw_rect(img, fx0 + 14, fy1 - 13, fx1 - 14, fy1 - 4, dark_grey)
    draw_rect(img, fx0 + 14, fy1 - 9, fx1 - 14, fy1 - 8, yellow_lo)
    draw_rect(img, fx0 + 2, fy1 - 13, fx0 + 10, fy1 - 6, dark_grey)
    draw_rect(img, fx1 - 10, fy1 - 13, fx1 - 2, fy1 - 6, dark_grey)

    # Rear fascia
    rx0, ry0, rx1, ry1 = RECT_REAR
    draw_rect(img, rx0, ry0, rx1, ry1, yellow)
    draw_checker(img, rx0 + 4, ry0 + 10, rx1 - 4, ry0 + 16, 3, black, yellow, rows=2)
    draw_rect(img, rx0 + 14, ry0 + 4, rx1 - 14, ry0 + 7, chrome)
    draw_rect(img, rx0 + 8, ry1 - 8, rx1 - 8, ry1 - 2, dark_grey)

    # Querétaro Classic Plate: 76-20-TGH (clean wide padding, crisp compact font!)
    px0, py0, px1, py1 = RECT_PLATE
    draw_rect(img, px0, py0, px1, py1, white)
    draw_rect(img, px0, py0, px1, py0 + 2, dark_grey)
    draw_rect(img, px0, py1 - 2, px1, py1, dark_grey)
    draw_rect(img, px0, py0, px0 + 2, py1, dark_grey)
    draw_rect(img, px1 - 2, py0, px1, py1, dark_grey)
    draw_rect(img, px0 + 2, py1 - 10, px1 - 2, py1 - 2, red_plate)
    draw_text_compact(img, "76-20-TGH", px0 + 10, py0 + 7, blue_plate, sx=1, sy=2, spacing=2)
    draw_text_compact(img, "QUERETARO", px0 + 14, py1 - 8, white, sx=1, sy=1, spacing=1)

    # Roof TAXI sign front/rear + clean solid side caps
    sx0, sy0, sx1, sy1 = RECT_SIGN
    draw_rect(img, sx0, sy0, sx1, sy1, hex_rgba("#FFF2A8"))
    draw_rect(img, sx0, sy0, sx1, sy0 + 3, hex_rgba("#E0A812"))
    draw_rect(img, sx0, sy1 - 3, sx1, sy1, hex_rgba("#E0A812"))
    draw_text(img, "TAXI", sx0 + 5, sy0 + 7, black, sx=2, sy=3, spacing=1, bold=True)

    draw_rect(img, *RECT_YELLOW, yellow)
    draw_rect(img, *RECT_SIGN_SIDE, hex_rgba("#FFF2A8"))

    add_ps1_weathering(img, seed=101, strength=5, y_max=150)
    return img


def paint_side_qrotaxi(img, rect, front_on_left=True):
    """Exact official modern QroTaxi livery matching Refs_taxis/6.56.46 & 6.57.08."""
    x0, y0, x1, y1 = rect
    w = x1 - x0
    white = hex_rgba("#F2F5F8")
    blue = hex_rgba("#239BD6")
    blue_dk = hex_rgba("#167BB0")
    yellow = hex_rgba("#F2BD1A")
    dark = hex_rgba("#1D2228")
    grey_seam = hex_rgba("#B4C0CA")

    draw_rect(img, x0, y0, x1, y1, white)

    if front_on_left:
        fx_end = x0 + int(w * 0.29)
        draw_rect(img, x0, y0, fx_end, y1, blue)
        bx0 = x0 + int(w * 0.62)
        bx1 = x0 + int(w * 0.85)
        draw_rect(img, bx0, y0, bx1, y1, blue)
        # Yellow rocker sill across bottom
        draw_rect(img, x0 + int(w * 0.14), y1 - 10, x1, y1, yellow)
        draw_rect(img, x0 + int(w * 0.08), y1 - 9, x0 + int(w * 0.22), y1, yellow)

        # Signature double concentric yellow/white arch around front wheel!
        arch_cx = x0 + int(w * 0.19)
        arch_cy = y1 - 2
        draw_circle_ring(img, arch_cx, arch_cy, 29, 34, yellow, y_min=y0 + 10, y_max=y1, x_min=x0, x_max=fx_end + 14)
        draw_circle_ring(img, arch_cx, arch_cy, 34, 38, white, y_min=y0 + 10, y_max=y1, x_min=x0, x_max=fx_end + 18)
        draw_circle_ring(img, arch_cx, arch_cy, 38, 43, yellow, y_min=y0 + 10, y_max=y1, x_min=x0, x_max=fx_end + 22)

        # Twin parallel yellow stripes running across door beltline!
        st_y = y0 + 20
        draw_rect(img, arch_cx + 12, st_y, x1, st_y + 4, yellow)
        draw_rect(img, arch_cx + 12, st_y + 4, x1, st_y + 7, white)
        draw_rect(img, arch_cx + 12, st_y + 7, x1, st_y + 11, yellow)

        # Rear blue band stylized double-line yellow loop (matches Photo 2!)
        loop_cx = bx0 + int((bx1 - bx0) * 0.50)
        loop_cy = y1 - 20
        draw_circle_ring(img, loop_cx, loop_cy, 12, 15, yellow, y_min=y0 + 18, y_max=y1 - 6, x_min=bx0, x_max=bx1 + 6)
        draw_circle_ring(img, loop_cx, loop_cy, 15, 17, white, y_min=y0 + 18, y_max=y1 - 6, x_min=bx0, x_max=bx1 + 6)
        draw_circle_ring(img, loop_cx, loop_cy, 17, 20, yellow, y_min=y0 + 18, y_max=y1 - 6, x_min=bx0, x_max=bx1 + 6)
        draw_rect(img, loop_cx + 12, y0 + 4, loop_cx + 16, loop_cy, yellow)

        # Yellow nose sliver connecting cleanly to yellow hood
        draw_rect(img, x0, y0, fx_end - 6, y0 + 9, yellow)

        # Door seams
        for frac in (0.31, 0.58, 0.80):
            sx = x0 + int(w * frac)
            draw_rect(img, sx, y0 + 14, sx + 1, y1 - 10, grey_seam if frac < 0.6 else blue_dk)

        # Colorful qro Taxi logo centered cleanly inside white front door!
        draw_qro_logo(img, x0 + int(w * 0.34), y0 + 34, scale=1.40, include_taxi=True, taxi_color=dark)
        draw_text_compact(img, "SANTIAGO DE QRO", x0 + int(w * 0.335), y0 + 52, hex_rgba("#4E5862"), sx=1, sy=1, spacing=1)
    else:
        fx_start = x1 - int(w * 0.29)
        draw_rect(img, fx_start, y0, x1, y1, blue)
        bx0 = x0 + int(w * 0.15)
        bx1 = x0 + int(w * 0.38)
        draw_rect(img, bx0, y0, bx1, y1, blue)
        draw_rect(img, x0, y1 - 10, x1 - int(w * 0.14), y1, yellow)
        draw_rect(img, x1 - int(w * 0.22), y1 - 9, x1 - int(w * 0.08), y1, yellow)

        arch_cx = x1 - int(w * 0.19)
        arch_cy = y1 - 2
        draw_circle_ring(img, arch_cx, arch_cy, 29, 34, yellow, y_min=y0 + 10, y_max=y1, x_min=fx_start - 14, x_max=x1)
        draw_circle_ring(img, arch_cx, arch_cy, 34, 38, white, y_min=y0 + 10, y_max=y1, x_min=fx_start - 18, x_max=x1)
        draw_circle_ring(img, arch_cx, arch_cy, 38, 43, yellow, y_min=y0 + 10, y_max=y1, x_min=fx_start - 22, x_max=x1)

        st_y = y0 + 20
        draw_rect(img, x0, st_y, arch_cx - 12, st_y + 4, yellow)
        draw_rect(img, x0, st_y + 4, arch_cx - 12, st_y + 7, white)
        draw_rect(img, x0, st_y + 7, arch_cx - 12, st_y + 11, yellow)

        loop_cx = bx0 + int((bx1 - bx0) * 0.50)
        loop_cy = y1 - 20
        draw_circle_ring(img, loop_cx, loop_cy, 12, 15, yellow, y_min=y0 + 18, y_max=y1 - 6, x_min=bx0 - 6, x_max=bx1)
        draw_circle_ring(img, loop_cx, loop_cy, 15, 17, white, y_min=y0 + 18, y_max=y1 - 6, x_min=bx0 - 6, x_max=bx1)
        draw_circle_ring(img, loop_cx, loop_cy, 17, 20, yellow, y_min=y0 + 18, y_max=y1 - 6, x_min=bx0 - 6, x_max=bx1)
        draw_rect(img, loop_cx - 16, y0 + 4, loop_cx - 12, loop_cy, yellow)

        draw_rect(img, fx_start + 6, y0, x1, y0 + 9, yellow)

        for frac in (0.20, 0.42, 0.69):
            sx = x0 + int(w * frac)
            draw_rect(img, sx, y0 + 14, sx + 1, y1 - 10, grey_seam if frac > 0.4 else blue_dk)

        draw_qro_logo(img, x0 + int(w * 0.425), y0 + 34, scale=1.40, include_taxi=True, taxi_color=dark)
        draw_text_compact(img, "SANTIAGO DE QRO", x0 + int(w * 0.42), y0 + 52, hex_rgba("#4E5862"), sx=1, sy=1, spacing=1)


def generate_atlas_qrotaxi():
    img = np.zeros((ATLAS_H, ATLAS_W, 4), dtype=np.uint8)
    white = hex_rgba("#F2F5F8")
    blue = hex_rgba("#239BD6")
    yellow = hex_rgba("#F2BD1A")
    dark = hex_rgba("#1D2228")
    blue_plate = hex_rgba("#164373")
    chrome = hex_rgba("#D2D8DE")

    img[:, :] = white
    paint_side_qrotaxi(img, RECT_SIDE_L, front_on_left=True)
    paint_side_qrotaxi(img, RECT_SIDE_R, front_on_left=False)

    # Dedicated HOOD rect: golden yellow with blue front lip & colorful qro Taxi logo!
    hx0, hy0, hx1, hy1 = RECT_HOOD
    hw, hh = hx1 - hx0, hy1 - hy0
    draw_rect(img, hx0, hy0, hx1, hy1, yellow)
    draw_rect(img, hx0, hy0, hx1, hy0 + 4, blue)
    # Side edges slightly white only near windshield corners? No, Photo 5 shows full yellow hood!
    stamp = np.zeros((28, 96, 4), dtype=np.uint8)
    stamp[:, :] = yellow
    draw_qro_logo(stamp, 6, 4, scale=1.60, include_taxi=False, ring_bg=yellow)
    draw_text(stamp, "Taxi", 50, 6, dark, sx=2, sy=2, spacing=0, bold=True)
    stamp = np.flipud(np.fliplr(stamp))
    sx_pos = hx0 + (hw - 96) // 2
    sy_pos = hy0 + 14
    img[sy_pos:sy_pos + 28, sx_pos:sx_pos + 96] = stamp

    # Roof rect: golden yellow center flanked by white side rails!
    rfx0, rfy0, rfx1, rfy1 = RECT_ROOF
    draw_rect(img, rfx0, rfy0, rfx1, rfy1, white)
    draw_rect(img, rfx0 + 10, rfy0 + 2, rfx1 - 10, rfy1 - 2, yellow)

    # Trunk rect: clean white top with crisp blue rear band
    tx0, ty0, tx1, ty1 = RECT_TRUNK
    draw_rect(img, tx0, ty0, tx1, ty1, white)
    draw_rect(img, tx0, ty1 - 14, tx1, ty1 - 4, blue)
    draw_rect(img, tx0, ty1 - 4, tx1, ty1, yellow)

    # Front fascia: SKY BLUE bumper (matches Photo 5!) + compact QR sticker
    fx0, fy0, fx1, fy1 = RECT_FRONT
    draw_rect(img, fx0, fy0, fx1, fy1, blue)
    draw_rect(img, fx0 + 6, fy0, fx1 - 6, fy0 + 3, yellow)
    draw_rect(img, fx0 + 14, fy1 - 13, fx1 - 14, fy1 - 4, dark)
    draw_rect(img, fx0 + 2, fy1 - 13, fx0 + 10, fy1 - 6, dark)
    draw_rect(img, fx1 - 10, fy1 - 13, fx1 - 2, fy1 - 6, dark)
    # Crisp tiny vertical QR sticker on right/passenger bumper (matches Photo 5!)
    qrx0, qry0 = fx0 + 7, fy0 + 9
    draw_rect(img, qrx0, qry0, qrx0 + 7, qry0 + 12, yellow)
    draw_rect(img, qrx0 + 1, qry0 + 1, qrx0 + 6, qry0 + 9, white)
    draw_checker(img, qrx0 + 2, qry0 + 2, qrx0 + 5, qry0 + 8, 1, dark, white, rows=6)

    # Rear fascia: clean white upper trunk, blue bumper wrap, yellow lower valance
    rx0, ry0, rx1, ry1 = RECT_REAR
    draw_rect(img, rx0, ry0, rx1, ry1, white)
    draw_rect(img, rx0, ry0 + 13, rx1, ry1 - 5, blue)
    draw_rect(img, rx0, ry1 - 5, rx1, ry1, yellow)
    draw_rect(img, rx0 + 14, ry0 + 5, rx1 - 14, ry0 + 8, chrome)

    # Modern Querétaro Plate: QRO-000-O (blue bottom band, crisp compact font!)
    px0, py0, px1, py1 = RECT_PLATE
    draw_rect(img, px0, py0, px1, py1, white)
    draw_rect(img, px0, py0, px1, py0 + 2, blue_plate)
    draw_rect(img, px0, py1 - 2, px1, py1, blue_plate)
    draw_rect(img, px0, py0, px0 + 2, py1, blue_plate)
    draw_rect(img, px1 - 2, py0, px1, py1, blue_plate)
    draw_rect(img, px0 + 2, py1 - 10, px1 - 2, py1 - 2, blue_plate)
    draw_text_compact(img, "QRO-000-O", px0 + 10, py0 + 7, dark, sx=1, sy=2, spacing=2)
    draw_text_compact(img, "QUERETARO", px0 + 14, py1 - 8, white, sx=1, sy=1, spacing=1)

    # Roof TAXI sign front/rear + clean solid side caps
    sx0, sy0, sx1, sy1 = RECT_SIGN
    draw_rect(img, sx0, sy0, sx1, sy1, hex_rgba("#FFF7CC"))
    draw_rect(img, sx0, sy0, sx1, sy0 + 4, blue)
    draw_rect(img, sx0, sy1 - 4, sx1, sy1, yellow)
    draw_text(img, "TAXI", sx0 + 5, sy0 + 7, dark, sx=2, sy=3, spacing=1, bold=True)

    draw_rect(img, *RECT_YELLOW, yellow)
    draw_rect(img, *RECT_SIGN_SIDE, hex_rgba("#FFF7CC"))

    add_ps1_weathering(img, seed=202, strength=5, y_max=150)
    return img


# ---------------------------------------------------------------------------
# Materials (distinct emissive names for Three.js night/sunset glow!)
# ---------------------------------------------------------------------------
def make_textured_material(name, blender_img, roughness=0.38, metallic=0.12, emission_strength=0.0):
    if name in bpy.data.materials:
        bpy.data.materials.remove(bpy.data.materials[name])
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic

    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = blender_img
    tex.interpolation = "Closest"  # Exports as NearestFilter in glTF!
    tex.extension = "EXTEND"

    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    if emission_strength > 0.0:
        nt.links.new(tex.outputs["Color"], bsdf.inputs["Emission Color"])
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return mat


def make_solid_material(name, rgba, roughness=0.5, metallic=0.0, emission=None, emission_strength=0.0):
    if name in bpy.data.materials:
        bpy.data.materials.remove(bpy.data.materials[name])
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = rgba
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if emission is not None:
        bsdf.inputs["Emission Color"].default_value = emission
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


# ---------------------------------------------------------------------------
# Rounded low-poly sedan geometry builder (Blender coords: +Y forward, +Z up)
# ---------------------------------------------------------------------------
def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def set_smooth_shading(mesh):
    for p in mesh.polygons:
        p.use_smooth = True


def build_sedan_body(name, mats):
    """
    Sculpted rounded compact sedan (Nissan Versa inspired) with tumblehome,
    curved nose/tail, recessed wheel-well cutouts, and dedicated UV zones
    (Hood, Roof, Trunk, Left Side, Right Side, Front Fascia, Rear Fascia).
    """
    stations = [
        # y       z_bot  z_arch z_belt z_roof  hw_b  hw_m  hw_lt hw_rf  cabin
        (-2.06,   0.30,  0.30,  0.58,  0.79,   0.52, 0.62, 0.59, 0.50,  False),
        (-1.95,   0.24,  0.24,  0.64,  0.94,   0.64, 0.77, 0.74, 0.63,  False),
        (-1.74,   0.22,  0.22,  0.93,  0.98,   0.71, 0.83, 0.80, 0.67,  False),
        (-1.64,   0.22,  0.28,  0.94,  0.99,   0.72, 0.84, 0.81, 0.68,  False),
        (-1.50,   0.22,  0.54,  0.95,  0.99,   0.73, 0.84, 0.81, 0.68,  False),
        (-1.29,   0.22,  0.66,  0.95,  1.00,   0.73, 0.84, 0.81, 0.68,  False),
        (-1.08,   0.22,  0.54,  0.94,  1.00,   0.73, 0.84, 0.81, 0.68,  False),
        (-0.94,   0.21,  0.26,  0.94,  1.02,   0.73, 0.84, 0.81, 0.68,  False),
        (-0.76,   0.21,  0.21,  0.93,  1.42,   0.74, 0.84, 0.81, 0.60,  True),
        (-0.24,   0.20,  0.20,  0.92,  1.48,   0.74, 0.84, 0.81, 0.61,  True),
        ( 0.28,   0.20,  0.20,  0.90,  1.46,   0.74, 0.84, 0.81, 0.61,  True),
        ( 0.44,   0.20,  0.20,  0.89,  1.41,   0.74, 0.84, 0.81, 0.59,  True),
        ( 0.90,   0.20,  0.20,  0.88,  0.93,   0.73, 0.83, 0.80, 0.67,  False),
        ( 0.96,   0.21,  0.27,  0.88,  0.92,   0.73, 0.83, 0.80, 0.67,  False),
        ( 1.09,   0.21,  0.54,  0.87,  0.91,   0.72, 0.83, 0.80, 0.67,  False),
        ( 1.29,   0.21,  0.66,  0.85,  0.89,   0.72, 0.83, 0.79, 0.66,  False),
        ( 1.49,   0.22,  0.54,  0.82,  0.85,   0.71, 0.82, 0.78, 0.64,  False),
        ( 1.63,   0.22,  0.27,  0.79,  0.82,   0.70, 0.81, 0.77, 0.62,  False),
        ( 1.78,   0.22,  0.22,  0.75,  0.78,   0.68, 0.79, 0.75, 0.60,  False),
        ( 1.95,   0.23,  0.23,  0.65,  0.72,   0.61, 0.74, 0.70, 0.55,  False),
        ( 2.06,   0.28,  0.28,  0.54,  0.66,   0.48, 0.60, 0.56, 0.44,  False),
    ]

    bm = bmesh.new()
    rings = []

    for (y, zb, za, zlt, zrf, hwb, hwm, hwlt, hwrf, cabin) in stations:
        is_arch = za > zb + 0.03
        inner_x = 0.50 if is_arch else hwb
        z_low_outer = za if is_arch else (zb + 0.02)
        z_mid = max(z_low_outer + 0.04, lerp(zb, zlt, 0.52))
        hw_low_outer = hwm - (0.01 if is_arch else 0.03)
        z_shoulder = zlt
        z_roof_corner = lerp(zlt, zrf, 0.88) if cabin else (zrf - 0.012)
        hw_win_top = lerp(hwlt, hwrf, 0.78) if cabin else hwrf
        z_crown = zrf + (0.018 if cabin else 0.014)

        pts = [
            Vector((0.0,           y, zb)),
            Vector(( inner_x,      y, zb)),
            Vector(( hw_low_outer, y, z_low_outer)),
            Vector(( hwm,          y, z_mid)),
            Vector(( hwlt,         y, z_shoulder)),
            Vector(( hw_win_top,   y, z_roof_corner)),
            Vector(( 0.0,          y, z_crown)),
            Vector((-hw_win_top,   y, z_roof_corner)),
            Vector((-hwlt,         y, z_shoulder)),
            Vector((-hwm,          y, z_mid)),
            Vector((-hw_low_outer, y, z_low_outer)),
            Vector((-inner_x,      y, zb)),
        ]
        rings.append([bm.verts.new(p) for p in pts])

    n = len(rings[0])
    # Material indices: 0=Body, 1=Glass, 2=DarkTrim
    for i in range(len(rings) - 1):
        r0 = rings[i]
        r1 = rings[i + 1]
        y_mid = 0.5 * (stations[i][0] + stations[i + 1][0])
        is_side_glass = (-0.82 <= y_mid <= 0.74)
        is_rear_win = (-0.98 <= y_mid <= -0.72)
        is_front_win = (0.42 <= y_mid <= 0.92)
        for j in range(n):
            j2 = (j + 1) % n
            f = bm.faces.new((r0[j], r0[j2], r1[j2], r1[j]))
            f.material_index = 0
            if j in (0, 11):
                f.material_index = 2
            if j in (1, 10) and (stations[i][2] > stations[i][1] + 0.03 or stations[i + 1][2] > stations[i + 1][1] + 0.03):
                f.material_index = 2
            if (is_front_win or is_rear_win) and j in (5, 6):
                f.material_index = 1
            if is_side_glass and j in (4, 7):
                f.material_index = 1

    def cap_ring(ring, reverse=False):
        center = sum((v.co for v in ring), Vector()) / len(ring)
        vc = bm.verts.new(center)
        for j in range(len(ring)):
            j2 = (j + 1) % len(ring)
            verts = (ring[j2], ring[j], vc) if reverse else (ring[j], ring[j2], vc)
            f = bm.faces.new(verts)
            f.material_index = 0

    cap_ring(rings[0], reverse=True)
    cap_ring(rings[-1], reverse=False)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    # Smart face-group UV projection with dedicated Hood, Roof, Trunk, Sides, Front, Rear!
    uv_layer = bm.loops.layers.uv.new("UVMap")
    y_min, y_max = -2.06, 2.06

    for f in bm.faces:
        if f.material_index != 0:
            for loop in f.loops:
                loop[uv_layer].uv = (0.5, 0.5)
            continue

        nrm = f.normal
        fc = f.calc_center_median()
        ay, az = abs(nrm.y), abs(nrm.z)

        # Hood top faces (ONLY y > 0.88, z > 0.65 -> full dedicated RECT_HOOD!)
        if fc.y > 0.86 and fc.z > 0.64 and az > 0.34 and nrm.z > 0:
            x0, py0, x1, py1 = RECT_HOOD
            for loop in f.loops:
                co = loop.vert.co
                tx = (co.x + 0.78) / 1.56
                ty = (1.96 - co.y) / (1.96 - 0.90)
                px = lerp(x0 + 2, x1 - 2, max(0.0, min(1.0, tx)))
                py = lerp(py0 + 2, py1 - 2, max(0.0, min(1.0, ty)))
                loop[uv_layer].uv = px_to_uv(px, py)
        # Roof top faces
        elif -0.80 <= fc.y <= 0.50 and fc.z > 1.32 and nrm.z > 0.45:
            x0, py0, x1, py1 = RECT_ROOF
            for loop in f.loops:
                co = loop.vert.co
                tx = (co.x + 0.62) / 1.24
                ty = (0.44 - co.y) / (0.44 - (-0.76))
                px = lerp(x0 + 1, x1 - 1, max(0.0, min(1.0, tx)))
                py = lerp(py0 + 1, py1 - 1, max(0.0, min(1.0, ty)))
                loop[uv_layer].uv = px_to_uv(px, py)
        # Trunk top faces
        elif fc.y < -0.90 and fc.z > 0.86 and nrm.z > 0.40:
            x0, py0, x1, py1 = RECT_TRUNK
            for loop in f.loops:
                co = loop.vert.co
                tx = (co.x + 0.76) / 1.52
                ty = (-0.94 - co.y) / (-0.94 - (-1.96))
                px = lerp(x0 + 1, x1 - 1, max(0.0, min(1.0, tx)))
                py = lerp(py0 + 1, py1 - 1, max(0.0, min(1.0, ty)))
                loop[uv_layer].uv = px_to_uv(px, py)
        # Front fascia / bumper
        elif ay > 0.50 and fc.y > 1.88:
            x0, py0, x1, py1 = RECT_FRONT
            for loop in f.loops:
                co = loop.vert.co
                tx = (co.x + 0.72) / 1.44
                ty = (0.74 - co.z) / 0.50
                px = lerp(x0 + 1, x1 - 1, max(0.0, min(1.0, tx)))
                py = lerp(py0 + 1, py1 - 1, max(0.0, min(1.0, ty)))
                loop[uv_layer].uv = px_to_uv(px, py)
        # Rear fascia / bumper
        elif ay > 0.48 and fc.y < -1.88:
            x0, py0, x1, py1 = RECT_REAR
            for loop in f.loops:
                co = loop.vert.co
                tx = (0.74 - co.x) / 1.48
                ty = (0.98 - co.z) / 0.74
                px = lerp(x0 + 1, x1 - 1, max(0.0, min(1.0, tx)))
                py = lerp(py0 + 1, py1 - 1, max(0.0, min(1.0, ty)))
                loop[uv_layer].uv = px_to_uv(px, py)
        # Left side (-X): front +Y on LEFT of RECT_SIDE_L
        elif fc.x < 0:
            x0, py0, x1, py1 = RECT_SIDE_L
            for loop in f.loops:
                co = loop.vert.co
                tx = (y_max - co.y) / (y_max - y_min)
                ty = (1.06 - co.z) / (1.06 - 0.19)
                px = lerp(x0 + 1, x1 - 1, max(0.0, min(1.0, tx)))
                py = lerp(py0 + 1, py1 - 1, max(0.0, min(1.0, ty)))
                loop[uv_layer].uv = px_to_uv(px, py)
        # Right side (+X): rear -Y on LEFT of RECT_SIDE_R
        else:
            x0, py0, x1, py1 = RECT_SIDE_R
            for loop in f.loops:
                co = loop.vert.co
                tx = (co.y - y_min) / (y_max - y_min)
                ty = (1.06 - co.z) / (1.06 - 0.19)
                px = lerp(x0 + 1, x1 - 1, max(0.0, min(1.0, tx)))
                py = lerp(py0 + 1, py1 - 1, max(0.0, min(1.0, ty)))
                loop[uv_layer].uv = px_to_uv(px, py)

    # Dark inner wheel-well backing drums so you never see through the car
    for wy in (-1.29, 1.29):
        for sx in (-1.0, 1.0):
            ret = bmesh.ops.create_cone(
                bm, cap_ends=True, cap_tris=False, segments=10,
                radius1=0.35, radius2=0.35, depth=0.26,
            )
            verts = ret["verts"]
            for v in verts:
                ox, oy, oz = v.co.x, v.co.y, v.co.z
                v.co = Vector((oz + sx * 0.56, oy + wy, ox + 0.34))
            vset = set(verts)
            for f in bm.faces:
                if all(v in vset for v in f.verts):
                    f.material_index = 2

    mesh = bpy.data.meshes.new(name + "_Mesh")
    bm.to_mesh(mesh)
    bm.free()

    set_smooth_shading(mesh)
    obj = bpy.data.objects.new(name, mesh)
    for m in mats:
        obj.data.materials.append(m)
    bpy.context.collection.objects.link(obj)
    return obj


def add_box_uv(
    bm, uv_layer, center, size, mat_idx,
    uv_rect=None, side_uv_rect=None, rot_x=0.0, rot_z=0.0,
):
    """Create a rotated box with optional separate UV rect for front/rear vs side/top/bottom faces."""
    ret = bmesh.ops.create_cube(bm, size=1.0)
    verts = ret["verts"]
    cx, sy_sin = math.cos(rot_x), math.sin(rot_x)
    czr, szr = math.cos(rot_z), math.sin(rot_z)
    for v in verts:
        x = v.co.x * size[0]
        y = v.co.y * size[1]
        z = v.co.z * size[2]
        y1 = y * cx - z * sy_sin
        z1 = y * sy_sin + z * cx
        x2 = x * czr - y1 * szr
        y2 = x * szr + y1 * czr
        v.co = Vector((x2 + center[0], y2 + center[1], z1 + center[2]))

    vset = set(verts)
    for f in bm.faces:
        if all(v in vset for v in f.verts):
            f.material_index = mat_idx
            n = f.normal
            ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
            active_rect = uv_rect
            if side_uv_rect is not None and not (ay >= ax and ay >= az):
                active_rect = side_uv_rect
            if active_rect is not None:
                x0, py0, x1, py1 = active_rect
                for loop in f.loops:
                    co = loop.vert.co
                    if ay >= ax and ay >= az:
                        u = (co.x - (center[0] - size[0] * 0.5)) / max(1e-4, size[0])
                        v = (co.z - (center[2] - size[2] * 0.5)) / max(1e-4, size[2])
                        if n.y > 0:
                            u = 1.0 - u
                    elif ax >= az:
                        u = (co.y - (center[1] - size[1] * 0.5)) / max(1e-4, size[1])
                        v = (co.z - (center[2] - size[2] * 0.5)) / max(1e-4, size[2])
                    else:
                        u = (co.x - (center[0] - size[0] * 0.5)) / max(1e-4, size[0])
                        v = (co.y - (center[1] - size[1] * 0.5)) / max(1e-4, size[1])
                    px = lerp(x0 + 1, x1 - 1, max(0.0, min(1.0, u)))
                    py = lerp(py1 - 1, py0 + 1, max(0.0, min(1.0, v)))
                    loop[uv_layer].uv = px_to_uv(px, py)


def build_trim_and_lights(name, is_qrotaxi, mats):
    """
    Flush, sculpted hero details:
      - Recessed Nissan V-motion grille + chrome V-trim + emblem
      - Flush swept-back headlights (Mat_Headlight) & wrap-around taillights (Mat_Taillight)
      - Sleek painted A-pillars, B-pillars, C-pillar accents & windshield wiper bar
      - Solid-yellow side mirrors (tight width inside halfW=0.92 m!)
      - Front & rear Querétaro plates (RECT_PLATE)
      - Glowing roof TAXI sign (Mat_TaxiSign — NO backwards text on end caps!)
    """
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    M_BODY, M_GLASS, M_DARK, M_CHROME, M_HL, M_TL, M_SIGN = 0, 1, 2, 3, 4, 5, 6

    # --- 1. Recessed Nissan V-motion Grille + Chrome V-bars ---
    add_box_uv(bm, uv_layer, (0.0, 2.025, 0.595), (0.68, 0.09, 0.14), M_DARK, rot_x=0.22)
    for sx in (-1.0, 1.0):
        add_box_uv(bm, uv_layer, (sx * 0.295, 2.055, 0.598), (0.042, 0.055, 0.15), M_CHROME, rot_x=0.22, rot_z=sx * 0.24)
    add_box_uv(bm, uv_layer, (0.0, 2.062, 0.522), (0.48, 0.048, 0.028), M_CHROME)
    add_box_uv(bm, uv_layer, (0.0, 2.072, 0.600), (0.092, 0.032, 0.08), M_CHROME)

    # --- 2. Flush Swept-Back Headlights (tucked cleanly ON the curved front corners!) ---
    for sx in (-1.0, 1.0):
        add_box_uv(bm, uv_layer, (sx * 0.545, 1.945, 0.655), (0.31, 0.13, 0.115), M_DARK, rot_x=0.26, rot_z=sx * -0.50)
        add_box_uv(bm, uv_layer, (sx * 0.555, 1.968, 0.660), (0.275, 0.118, 0.095), M_HL, rot_x=0.26, rot_z=sx * -0.50)

    # --- 3. Flush Wrap-Around Taillights (hugging the rear bumper corners!) ---
    for sx in (-1.0, 1.0):
        add_box_uv(bm, uv_layer, (sx * 0.595, -1.962, 0.780), (0.30, 0.12, 0.125), M_DARK, rot_x=-0.16, rot_z=sx * 0.42)
        add_box_uv(bm, uv_layer, (sx * 0.605, -1.982, 0.782), (0.265, 0.112, 0.104), M_TL, rot_x=-0.16, rot_z=sx * 0.42)

    # --- 4. Front & Rear Querétaro License Plates ---
    add_box_uv(bm, uv_layer, (0.0, 2.072, 0.425), (0.34, 0.026, 0.17), M_BODY, uv_rect=RECT_PLATE)
    add_box_uv(bm, uv_layer, (0.0, -2.068, 0.52), (0.34, 0.026, 0.17), M_BODY, uv_rect=RECT_PLATE)

    # --- 5. Side Mirrors (solid pure yellow cap, tucked neatly inside halfW=0.92!) ---
    for sx in (-1.0, 1.0):
        add_box_uv(bm, uv_layer, (sx * 0.78, 0.60, 0.94), (0.11, 0.07, 0.045), M_DARK)
        add_box_uv(bm, uv_layer, (sx * 0.855, 0.58, 0.955), (0.12, 0.10, 0.088), M_BODY, uv_rect=RECT_YELLOW, rot_z=sx * -0.18)

    # --- 6. Door Handles (4x) ---
    for sx in (-1.0, 1.0):
        for hy in (0.10, -0.64):
            add_box_uv(bm, uv_layer, (sx * 0.835, hy, 0.82), (0.036, 0.14, 0.034), M_DARK)

    # --- 7. Exact endpoint-aligned A-pillars, B-pillars & Wiper bar (ZERO sticking out!) ---
    def add_strut(p0, p1, half_w, half_d, mat_idx, uv_rect=None):
        v0, v1 = Vector(p0), Vector(p1)
        mid = (v0 + v1) * 0.5
        d = v1 - v0
        length = d.length
        up = d.normalized()
        side = Vector((1.0, 0.0, 0.0))
        if abs(up.dot(side)) > 0.9:
            side = Vector((0.0, 1.0, 0.0))
        fwd = side.cross(up).normalized()
        side = up.cross(fwd).normalized()
        ret = bmesh.ops.create_cube(bm, size=1.0)
        vset = set(ret["verts"])
        for v in ret["verts"]:
            v.co = mid + side * (v.co.x * half_w * 2.0) + fwd * (v.co.y * half_d * 2.0) + up * (v.co.z * length)
        for f in bm.faces:
            if all(v in vset for v in f.verts):
                f.material_index = mat_idx
                if uv_rect is not None:
                    x0, py0, x1, py1 = uv_rect
                    cx_uv = (x0 + x1) * 0.5
                    cy_uv = (py0 + py1) * 0.5
                    for loop in f.loops:
                        loop[uv_layer].uv = px_to_uv(cx_uv, cy_uv)

    a_uv = RECT_YELLOW if not is_qrotaxi else (6, 214, 14, 240)
    for sx in (-1.0, 1.0):
        # Flush A-pillar seated EXACTLY on windshield glass seam:
        # station y=0.90 (x=±0.67, z=0.918) -> station y=0.44 (x=±0.638, z=1.348)
        add_strut((sx * 0.665, 0.892, 0.912), (sx * 0.630, 0.445, 1.344), 0.024, 0.015, M_BODY, uv_rect=a_uv)
        # Flush B-pillar hugging side glass tumblehome (tucked into exact drip rail z=1.39!)
        add_strut((sx * 0.790, -0.16, 0.922), (sx * 0.640, -0.16, 1.386), 0.022, 0.034, M_DARK)

    # Windshield wiper bar
    add_box_uv(bm, uv_layer, (0.0, 0.88, 0.945), (1.16, 0.048, 0.03), M_DARK)

    # --- 8. Short Roof Antenna ---
    add_box_uv(bm, uv_layer, (0.0, -0.56, 1.54), (0.022, 0.026, 0.16), M_DARK, rot_x=-0.38)

    # --- 9. Roof TAXI Sign (Mat_TaxiSign — front/rear text ONLY, solid caps!) ---
    if not is_qrotaxi:
        add_box_uv(bm, uv_layer, (0.0, 0.04, 1.505), (0.44, 0.18, 0.032), M_DARK)
        add_box_uv(bm, uv_layer, (0.0, 0.04, 1.572), (0.40, 0.14, 0.12), M_SIGN, uv_rect=RECT_SIGN, side_uv_rect=RECT_SIGN_SIDE)
    else:
        add_box_uv(bm, uv_layer, (0.0, 0.05, 1.505), (0.42, 0.20, 0.030), M_DARK)
        add_box_uv(bm, uv_layer, (0.0, 0.05, 1.564), (0.36, 0.15, 0.10), M_SIGN, uv_rect=RECT_SIGN, side_uv_rect=RECT_SIGN_SIDE)
        add_box_uv(bm, uv_layer, (0.0, 0.05, 1.618), (0.28, 0.10, 0.022), M_SIGN, uv_rect=RECT_SIGN_SIDE, side_uv_rect=RECT_SIGN_SIDE)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name + "_Mesh")
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(name, mesh)
    for m in mats:
        obj.data.materials.append(m)
    bpy.context.collection.objects.link(obj)
    return obj


def build_wheel(name, pos, is_right, mat_tire, mat_rim):
    """
    Chunky PS1 low-poly wheel with dark recessed inner dish + proud silver outer
    5-spoke alloy star so rolling motion reads crisply on BOTH sides!
    Origin = exact axle center. Radius = 0.315 m.
    """
    bm = bmesh.new()
    radius = 0.315
    width = 0.20
    sign_x = 1.0 if is_right else -1.0

    # Tire cylinder
    ret = bmesh.ops.create_cone(
        bm, cap_ends=True, cap_tris=False, segments=12,
        radius1=radius, radius2=radius, depth=width,
    )
    for v in ret["verts"]:
        ox, oy, oz = v.co.x, v.co.y, v.co.z
        v.co = Vector((oz, oy, ox))
    for f in bm.faces:
        f.material_index = 0

    # Outer silver rim barrel lip (slightly proud)
    lip_x = sign_x * (width * 0.5 + 0.004)
    ret_lip = bmesh.ops.create_cone(
        bm, cap_ends=True, cap_tris=False, segments=12,
        radius1=0.205, radius2=0.205, depth=0.018,
    )
    lset = set(ret_lip["verts"])
    for v in ret_lip["verts"]:
        ox, oy, oz = v.co.x, v.co.y, v.co.z
        v.co = Vector((oz + lip_x, oy, ox))
    for f in bm.faces:
        if all(v in lset for v in f.verts):
            f.material_index = 1

    # Recessed dark brake dish inside rim so silver 5-spokes pop sharply!
    dish_x = sign_x * (width * 0.5 + 0.015)
    ret_d = bmesh.ops.create_cone(
        bm, cap_ends=True, cap_tris=False, segments=10,
        radius1=0.165, radius2=0.165, depth=0.012,
    )
    dset = set(ret_d["verts"])
    for v in ret_d["verts"]:
        ox, oy, oz = v.co.x, v.co.y, v.co.z
        v.co = Vector((oz + dish_x, oy, ox))
    for f in bm.faces:
        if all(v in dset for v in f.verts):
            f.material_index = 0

    # Proud chunky 5-spoke silver alloy star
    spoke_x = sign_x * (width * 0.5 + 0.025)
    for k in range(5):
        ang = k * (2.0 * math.pi / 5.0)
        ret_s = bmesh.ops.create_cube(bm, size=1.0)
        svset = set(ret_s["verts"])
        for v in ret_s["verts"]:
            sx = v.co.x * 0.018 + spoke_x
            sy = v.co.y * 0.044
            sz = (v.co.z + 0.45) * 0.175
            ry = sy * math.cos(ang) - sz * math.sin(ang)
            rz = sy * math.sin(ang) + sz * math.cos(ang)
            v.co = Vector((sx, ry, rz))
        for f in bm.faces:
            if all(v in svset for v in f.verts):
                f.material_index = 1

    # Silver center hub cap
    ret_c = bmesh.ops.create_cone(
        bm, cap_ends=True, cap_tris=False, segments=8,
        radius1=0.056, radius2=0.056, depth=0.022,
    )
    cvset = set(ret_c["verts"])
    for v in ret_c["verts"]:
        ox, oy, oz = v.co.x, v.co.y, v.co.z
        v.co = Vector((oz + spoke_x + sign_x * 0.004, oy, ox))
    for f in bm.faces:
        if all(v in cvset for v in f.verts):
            f.material_index = 1

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name + "_Mesh")
    bm.to_mesh(mesh)
    bm.free()
    set_smooth_shading(mesh)

    obj = bpy.data.objects.new(name, mesh)
    obj.data.materials.append(mat_tire)
    obj.data.materials.append(mat_rim)
    obj.location = Vector(pos)
    bpy.context.collection.objects.link(obj)
    return obj


# ---------------------------------------------------------------------------
# Assemble, render previews, and export GLB
# ---------------------------------------------------------------------------
def build_taxi_model(variant):
    clear_scene()
    is_qrotaxi = variant == "qrotaxi"

    if is_qrotaxi:
        atlas_arr = generate_atlas_qrotaxi()
        atlas_img = np_to_blender_image("Tex_QroTaxi_Atlas", atlas_arr)
        mat_body = make_textured_material("Mat_Body_QroTaxi", atlas_img, roughness=0.36, metallic=0.14)
        mat_sign = make_textured_material("Mat_TaxiSign", atlas_img, roughness=0.25, metallic=0.0, emission_strength=1.15)
        glb_name = "qrotaxi_azul.glb"
        root_name = "QroTaxi_Azul"
    else:
        atlas_arr = generate_atlas_amarillo()
        atlas_img = np_to_blender_image("Tex_TaxiAmarillo_Atlas", atlas_arr)
        mat_body = make_textured_material("Mat_Body_Amarillo", atlas_img, roughness=0.38, metallic=0.12)
        mat_sign = make_textured_material("Mat_TaxiSign", atlas_img, roughness=0.25, metallic=0.0, emission_strength=1.15)
        glb_name = "taxi_amarillo.glb"
        root_name = "Taxi_Amarillo"

    mat_glass = make_solid_material("Mat_Glass", (0.06, 0.10, 0.16, 1.0), roughness=0.14, metallic=0.40)
    mat_dark = make_solid_material("Mat_Trim_Dark", (0.07, 0.075, 0.085, 1.0), roughness=0.80, metallic=0.05)
    mat_rim = make_solid_material("Mat_Rim_Silver", (0.78, 0.81, 0.84, 1.0), roughness=0.30, metallic=0.72)
    mat_hl = make_solid_material(
        "Mat_Headlight", (1.0, 0.96, 0.82, 1.0), roughness=0.15, metallic=0.1,
        emission=(1.0, 0.90, 0.62, 1.0), emission_strength=1.1,
    )
    mat_tl = make_solid_material(
        "Mat_Taillight", (0.82, 0.08, 0.08, 1.0), roughness=0.20, metallic=0.08,
        emission=(0.95, 0.10, 0.08, 1.0), emission_strength=1.0,
    )
    mats = [mat_body, mat_glass, mat_dark, mat_rim, mat_hl, mat_tl, mat_sign]

    root = bpy.data.objects.new(root_name, None)
    bpy.context.collection.objects.link(root)

    body = build_sedan_body(root_name + "_Body", mats)
    body.parent = root

    trim = build_trim_and_lights(root_name + "_Trim", is_qrotaxi, mats)
    trim.parent = root

    wheel_specs = [
        ("Wheel_FL", (-0.735,  1.29, 0.315), False),
        ("Wheel_FR", ( 0.735,  1.29, 0.315), True),
        ("Wheel_RL", (-0.735, -1.29, 0.315), False),
        ("Wheel_RR", ( 0.735, -1.29, 0.315), True),
    ]
    wheels = []
    for wname, wpos, is_r in wheel_specs:
        w = build_wheel(wname, wpos, is_r, mat_dark, mat_rim)
        w.parent = root
        wheels.append(w)

    bpy.context.view_layer.update()
    all_meshes = [body, trim] + wheels
    total_tris = 0
    min_b = Vector((1e9, 1e9, 1e9))
    max_b = Vector((-1e9, -1e9, -1e9))
    for obj in all_meshes:
        me = obj.data
        me.calc_loop_triangles()
        total_tris += len(me.loop_triangles)
        for corner in obj.bound_box:
            wc = obj.matrix_world @ Vector(corner)
            min_b.x = min(min_b.x, wc.x)
            min_b.y = min(min_b.y, wc.y)
            min_b.z = min(min_b.z, wc.z)
            max_b.x = max(max_b.x, wc.x)
            max_b.y = max(max_b.y, wc.y)
            max_b.z = max(max_b.z, wc.z)

    gltf_min = Vector((min_b.x, min_b.z, -max_b.y))
    gltf_max = Vector((max_b.x, max_b.z, -min_b.y))
    size_b = max_b - min_b
    print(f"[{glb_name}] Tris={total_tris} | Size WxLxH={size_b.x:.3f} x {size_b.y:.3f} x {size_b.z:.3f} m")
    print(f"[{glb_name}] glTF Y-up bbox: min=({gltf_min.x:.3f},{gltf_min.y:.3f},{gltf_min.z:.3f}) max=({gltf_max.x:.3f},{gltf_max.y:.3f},{gltf_max.z:.3f})")
    print(f"[{glb_name}] Materials: {[m.name for m in mats]}")

    glb_path = os.path.join(OUT_MODELS_DIR, glb_name)
    bpy.ops.object.select_all(action="DESELECT")
    root.select_set(True)
    for obj in all_meshes:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = root

    bpy.ops.export_scene.gltf(
        filepath=glb_path,
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=True,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
    )
    glb_size = os.path.getsize(glb_path)
    print(f"[{glb_name}] Exported {glb_path} ({glb_size:,} bytes = {glb_size/1024:.1f} KB)")

    save_png(atlas_arr, os.path.join(PREVIEW_DIR, f"atlas_{variant}.png"))
    render_previews(variant)
    return glb_size, total_tris


def render_previews(variant):
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE_NEXT"
    scene.render.resolution_x = 960
    scene.render.resolution_y = 600
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.eevee.taa_render_samples = 16

    world = bpy.data.worlds.new("DuskWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    bg.inputs["Color"].default_value = (0.34, 0.25, 0.38, 1.0)
    bg.inputs["Strength"].default_value = 1.05

    bpy.ops.mesh.primitive_plane_add(size=18.0, location=(0.0, 0.0, 0.0))
    ground = bpy.context.active_object
    ground.data.materials.append(make_solid_material("PreviewGround", (0.20, 0.19, 0.23, 1.0), roughness=0.9))

    sun_data = bpy.data.lights.new("SunKey", type="SUN")
    sun_data.energy = 3.2
    sun_data.color = (1.0, 0.88, 0.72)
    sun = bpy.data.objects.new("SunKey", sun_data)
    sun.rotation_euler = (math.radians(52), math.radians(12), math.radians(-130))
    bpy.context.collection.objects.link(sun)

    fill_data = bpy.data.lights.new("FillArea", type="AREA")
    fill_data.energy = 120.0
    fill_data.size = 5.0
    fill_data.color = (0.76, 0.84, 1.0)
    fill = bpy.data.objects.new("FillArea", fill_data)
    fill.location = (-3.8, -3.6, 2.8)
    bpy.context.collection.objects.link(fill)
    fill.rotation_euler = (Vector((0, 0, 0.7)) - fill.location).to_track_quat("-Z", "Y").to_euler()

    cam_data = bpy.data.cameras.new("PreviewCam")
    cam_data.lens = 42.0
    cam = bpy.data.objects.new("PreviewCam", cam_data)
    bpy.context.collection.objects.link(cam)
    scene.camera = cam

    views = [
        ("front34", Vector((-3.3, 4.1, 1.55)), Vector((0.0, 0.10, 0.72))),
        ("rear34",  Vector(( 3.3, -4.1, 1.65)), Vector((0.0, -0.10, 0.72))),
    ]
    for label, pos, target in views:
        cam.location = pos
        cam.rotation_euler = (target - pos).to_track_quat("-Z", "Y").to_euler()
        out_path = os.path.join(PREVIEW_DIR, f"{variant}_{label}.png")
        scene.render.filepath = out_path
        bpy.ops.render.render(write_still=True)
        print(f"Rendered {out_path}")


if __name__ == "__main__":
    build_taxi_model("amarillo")
    build_taxi_model("qrotaxi")
    print("ALL TAXIS BUILT SUCCESSFULLY.")
