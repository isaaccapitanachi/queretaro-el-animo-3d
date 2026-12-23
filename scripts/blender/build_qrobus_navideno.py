"""Build the QroBus Navideño hero model (PS1 / soft-nostalgia aesthetic) in Blender 4.5 LTS.

Outputs:
  - public/models/qrobus_navideno.glb  (forward = -Z, up = +Y, grounded at Y = 0, < 300 KB)
  - 3 dusk preview PNGs (front-3/4, rear-3/4, side) in QROBUS_PREVIEW_DIR.

Run headless:
  /Applications/Blender.app/Contents/MacOS/Blender --background --python scripts/blender/build_qrobus_navideno.py
"""

from __future__ import annotations

import math
import os
from pathlib import Path

import bmesh
import bpy
import numpy as np
from mathutils import Vector

REPO_ROOT = Path(__file__).resolve().parents[2]
OUT_GLB = REPO_ROOT / "public" / "models" / "qrobus_navideno.glb"
PREVIEW_DIR = Path(
    os.environ.get(
        "QROBUS_PREVIEW_DIR",
        "/Users/user/.gemini/antigravity/brain/c5c55a84-1cc2-4f3c-998b-f91363d20c70",
    )
)
RENDER_PREVIEWS = os.environ.get("QROBUS_SKIP_PREVIEWS", "0") != "1"

# Bus physical dimensions matching src/qrobus.ts (Blender coords: +Y forward, +Z up, +X right)
BUS_WIDTH = 2.52
BUS_HALF_W = BUS_WIDTH * 0.5
WHEEL_RADIUS = 0.46
WHEEL_WIDTH = 0.28
AXLE_X = 1.145         # matches src/qrobus.ts (1.14) and sits 0.025m proud of flank -> zero z-fight!
FRONT_AXLE_Y = 2.75    # Blender +Y -> glTF -Z = -2.75
REAR_AXLE_Y = -2.55    # Blender -Y -> glTF +Z = +2.55

BAYER_2X2 = np.array([[0, 2], [3, 1]], dtype=np.int16) - 1


# ---------------------------------------------------------------------------
# Pure-NumPy pixel canvas helpers (zero external deps like PIL required)
# ---------------------------------------------------------------------------

def hex_rgba(h: str, a: int = 255) -> tuple[int, int, int, int]:
    h = h.lstrip("#")
    return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16), a)


class PixelCanvas:
    """Top-down pixel buffer (y=0 is top), flipped vertically for Blender UV space."""

    def __init__(self, w: int, h: int, bg: tuple[int, int, int, int] = (0, 0, 0, 255)):
        self.w = w
        self.h = h
        self.buf = np.empty((h, w, 4), dtype=np.uint8)
        self.buf[:, :] = bg

    def rect(self, x0: int, y0: int, x1: int, y1: int, col: tuple[int, int, int, int]):
        x0, x1 = max(0, int(x0)), min(self.w, int(x1))
        y0, y1 = max(0, int(y0)), min(self.h, int(y1))
        if x1 > x0 and y1 > y0:
            self.buf[y0:y1, x0:x1] = col

    def circle(self, cx: float, cy: float, r: float, col: tuple[int, int, int, int], r_inner: float = 0.0):
        yy, xx = np.ogrid[:self.h, :self.w]
        d2 = (xx - cx) ** 2 + (yy - cy) ** 2
        mask = d2 <= r * r
        if r_inner > 0:
            mask &= d2 >= r_inner * r_inner
        self.buf[mask] = col

    def ring_arc(
        self,
        cx: float,
        cy: float,
        r_outer: float,
        r_inner: float,
        col: tuple[int, int, int, int],
        top_half: bool = True,
    ):
        yy, xx = np.ogrid[:self.h, :self.w]
        d2 = (xx - cx) ** 2 + (yy - cy) ** 2
        mask = (d2 <= r_outer * r_outer) & (d2 >= r_inner * r_inner)
        if top_half:
            mask &= yy <= cy + 0.5
        self.buf[mask] = col

    def poly_line(self, pts: list[tuple[float, float]], thickness: float, col: tuple[int, int, int, int]):
        half_t2 = (thickness * 0.5) ** 2
        yy, xx = np.ogrid[:self.h, :self.w]
        for (x0, y0), (x1, y1) in zip(pts[:-1], pts[1:]):
            vx, vy = x1 - x0, y1 - y0
            seg_len2 = vx * vx + vy * vy
            if seg_len2 < 1e-6:
                continue
            t = np.clip(((xx - x0) * vx + (yy - y0) * vy) / seg_len2, 0.0, 1.0)
            px = x0 + t * vx
            py = y0 + t * vy
            mask = (xx - px) ** 2 + (yy - py) ** 2 <= half_t2
            self.buf[mask] = col

    def add_ps1_dither(self, strength: int = 3):
        """Ordered Bayer 2x2 subtle PS1 dithering (crisp aesthetic + great PNG compression!)."""
        tiled = np.tile(BAYER_2X2, (self.h // 2 + 1, self.w // 2 + 1))[:self.h, :self.w]
        delta = (tiled * strength)[:, :, None]
        self.buf[:, :, :3] = np.clip(self.buf[:, :, :3].astype(np.int16) + delta, 0, 255).astype(np.uint8)

    def add_grime_bottom(self, height_px: int, strength: float = 0.24):
        for i in range(height_px):
            y = self.h - 1 - i
            if y < 0:
                break
            f = (1.0 - i / max(1, height_px)) * strength
            row = self.buf[y, :, :3].astype(np.float32)
            dust = np.array([46.0, 38.0, 32.0], dtype=np.float32)
            self.buf[y, :, :3] = np.clip(row * (1.0 - f) + dust * f, 0, 255).astype(np.uint8)

    def draw_text(self, x: int, y: int, text: str, col: tuple[int, int, int, int], scale: int = 1, spacing: int = 1):
        cx = x
        for ch in text:
            glyph = FONT_5X7.get(ch.upper(), FONT_5X7[" "])
            for gy, row in enumerate(glyph):
                for gx, bit in enumerate(row):
                    if bit == "#":
                        self.rect(cx + gx * scale, y + gy * scale, cx + (gx + 1) * scale, y + (gy + 1) * scale, col)
            cx += (len(glyph[0]) + spacing) * scale

    def to_blender_image(self, name: str) -> bpy.types.Image:
        img = bpy.data.images.new(name=name, width=self.w, height=self.h, alpha=True)
        flipped = np.flipud(self.buf).astype(np.float32) / 255.0
        img.pixels.foreach_set(flipped.ravel())
        img.pack()
        return img


FONT_5X7: dict[str, list[str]] = {
    " ": ["   ", "   ", "   ", "   ", "   ", "   ", "   "],
    "-": ["   ", "   ", "   ", "###", "   ", "   ", "   "],
    "0": [" ### ", "#   #", "#  ##", "# # #", "##  #", "#   #", " ### "],
    "1": ["  #  ", " ##  ", "  #  ", "  #  ", "  #  ", "  #  ", " ### "],
    "2": [" ### ", "#   #", "    #", "  ## ", " #   ", "#    ", "#####"],
    "3": [" ### ", "#   #", "    #", "  ## ", "    #", "#   #", " ### "],
    "5": ["#####", "#    ", "#### ", "    #", "    #", "#   #", " ### "],
    "6": [" ### ", "#   #", "#    ", "#### ", "#   #", "#   #", " ### "],
    "7": ["#####", "    #", "   # ", "  #  ", "  #  ", " #   ", " #   "],
    "8": [" ### ", "#   #", "#   #", " ### ", "#   #", "#   #", " ### "],
    "B": ["#### ", "#   #", "#   #", "#### ", "#   #", "#   #", "#### "],
    "O": [" ### ", "#   #", "#   #", "#   #", "#   #", "#   #", " ### "],
    "Q": [" ### ", "#   #", "#   #", "#   #", "# # #", "#  # ", " ## #"],
    "R": ["#### ", "#   #", "#   #", "#### ", "# #  ", "#  # ", "#   #"],
    "S": [" ####", "#    ", "#    ", " ### ", "    #", "    #", "#### "],
    "T": ["#####", "  #  ", "  #  ", "  #  ", "  #  ", "  #  ", "  #  "],
    "U": ["#   #", "#   #", "#   #", "#   #", "#   #", "#   #", " ### "],
}


def draw_snow_trim(c: PixelCanvas, y_base: int, amp: int = 4, freq: float = 0.20):
    snow_hi = hex_rgba("#f4f7ff")
    snow_sh = hex_rgba("#b8cfe8")
    for x in range(c.w):
        wave = int(round(amp * (0.5 + 0.5 * math.sin(x * freq + 0.7)) + 1.5 * math.sin(x * freq * 2.3)))
        c.rect(x, 0, x + 1, y_base + wave, snow_hi)
        c.rect(x, y_base + wave, x + 1, y_base + wave + 2, snow_sh)


def draw_santa_graphic(c: PixelCanvas, cx: int, cy: int):
    """Chunky PS1 pixel-art Santa waving with sack of gifts."""
    c.circle(cx - 10, cy + 10, 8.5, hex_rgba("#c96210"))
    c.rect(cx - 16, cy + 6, cx - 5, cy + 17, hex_rgba("#f29d1d"))
    c.rect(cx - 7, cy + 4, cx + 8, cy + 20, hex_rgba("#d91e2a"))
    c.rect(cx - 8, cy + 18, cx + 9, cy + 21, hex_rgba("#f6f8fc"))
    c.rect(cx - 1, cy + 4, cx + 2, cy + 20, hex_rgba("#f6f8fc"))
    c.rect(cx - 8, cy + 12, cx + 9, cy + 15, hex_rgba("#1b1f26"))
    c.rect(cx - 2, cy + 12, cx + 3, cy + 15, hex_rgba("#f2c12e"))
    c.rect(cx - 6, cy + 21, cx - 1, cy + 24, hex_rgba("#1b1f26"))
    c.rect(cx + 2, cy + 21, cx + 7, cy + 24, hex_rgba("#1b1f26"))
    c.circle(cx, cy - 3, 6, hex_rgba("#f2c2a2"))
    c.circle(cx, cy + 2, 7, hex_rgba("#f6f8fc"))
    c.rect(cx - 2, cy - 4, cx - 1, cy - 3, hex_rgba("#1c2026"))
    c.rect(cx + 2, cy - 4, cx + 3, cy - 3, hex_rgba("#1c2026"))
    c.circle(cx, cy - 1, 1.5, hex_rgba("#e62e36"))
    c.poly_line([(cx - 5, cy - 8), (cx + 1, cy - 15), (cx + 8, cy - 11)], 5, hex_rgba("#d91e2a"))
    c.rect(cx - 7, cy - 10, cx + 7, cy - 6, hex_rgba("#f6f8fc"))
    c.circle(cx + 9, cy - 10, 2.5, hex_rgba("#f6f8fc"))


def draw_gift_box(c: PixelCanvas, x: int, y: int, w: int, h: int, body_hex: str, rib_hex: str):
    c.rect(x, y, x + w, y + h, hex_rgba(body_hex))
    c.rect(x + w // 2 - 1, y, x + w // 2 + 1, y + h, hex_rgba(rib_hex))
    c.rect(x, y + h // 2 - 1, x + w, y + h // 2 + 1, hex_rgba(rib_hex))
    c.rect(x + w // 2 - 3, y - 2, x + w // 2 + 3, y, hex_rgba(rib_hex))


def draw_candy_frame(c: PixelCanvas, x0: int, y0: int, x1: int, y1: int, thick: int = 3):
    red = hex_rgba("#d91e2a")
    wht = hex_rgba("#f6f8fc")
    for x in range(max(0, x0 - thick), min(c.w, x1 + thick)):
        for y in range(max(0, y0 - thick), min(c.h, y0)):
            c.buf[y, x] = red if ((x + y) // 4) % 2 == 0 else wht
    for y in range(max(0, y0 - thick), min(c.h, y1)):
        for dx in range(thick):
            xl = max(0, min(c.w - 1, x0 - thick + dx))
            xr = max(0, min(c.w - 1, x1 + dx))
            c.buf[y, xl] = red if ((xl + y) // 4) % 2 == 0 else wht
            c.buf[y, xr] = red if ((xr + y) // 4) % 2 == 0 else wht


def draw_qrobus_logo(c: PixelCanvas, x: int, y: int, scale: int = 2):
    c.draw_text(x, y, "Q", hex_rgba("#38ccff"), scale=scale)
    c.draw_text(x + 6 * scale, y, "R", hex_rgba("#38e8a2"), scale=scale)
    c.draw_text(x + 12 * scale, y, "O", hex_rgba("#ff3498"), scale=scale)
    c.draw_text(x + 19 * scale, y, "BUS", hex_rgba("#f6f9ff"), scale=scale)


def build_flank_texture(is_right_side: bool) -> bpy.types.Image:
    w, h = 256, 96
    c = PixelCanvas(w, h, hex_rgba("#1494eb"))

    # Upper glossy dark smoked window surround
    c.rect(4, 10, w - 4, 48, hex_rgba("#111720"))

    # Sweeping Christmas green & QroBus teal livery waves
    yy, xx = np.ogrid[:h, :w]
    wave_teal = 56 + 10 * np.sin((xx / w) * math.pi * 2.2 + (0.4 if is_right_side else 1.8))
    wave_green = 48 + 8 * np.cos((xx / w) * math.pi * 2.0 + 0.5)
    c.buf[(yy >= wave_green) & (yy < h - 8)] = hex_rgba("#1aa84b")
    c.buf[(yy >= wave_teal) & (yy < h - 8)] = hex_rgba("#1cb59b")

    # Iconic bright blue lower skirt band + gold pin stripe
    c.rect(0, h - 8, w, h, hex_rgba("#0e7fd1"))
    c.rect(0, h - 10, w, h - 8, hex_rgba("#f2c12e"))

    if is_right_side:
        front_wx, rear_wx = 204, 61
        win_ranges = [(12, 50), (54, 92), (96, 130), (156, 188)]
    else:
        front_wx, rear_wx = 52, 195
        win_ranges = [(68, 102), (106, 144), (148, 186), (190, 232)]

    # Passenger smoked glass windows + subtle warm cabin glow at sill
    for x0, x1 in win_ranges:
        c.rect(x0, 16, x1, 44, hex_rgba("#1e3044"))
        c.rect(x0, 16, x1, 23, hex_rgba("#2f4c6e"))
        c.rect(x0 + 2, 37, x1 - 2, 43, hex_rgba("#7a5a32"))

    # QroBus pink / white / teal / gold concentric wheel-arch rings
    for wx, outer_col, mid_col, inner_col in [
        (front_wx, "#f4f7fc", "#e62e8a", "#22b89a"),
        (rear_wx, "#f4f7fc", "#f2b705", "#1494eb"),
    ]:
        c.ring_arc(wx, h - 4, 28, 25, hex_rgba(outer_col))
        c.ring_arc(wx, h - 4, 25, 20, hex_rgba(mid_col))
        c.ring_arc(wx, h - 4, 20, 16, hex_rgba(inner_col))
        c.circle(wx, h - 3, 15, hex_rgba("#0c0f14"))

    # Vertical gold QroBus accent pillar
    pillar_x = 186 if is_right_side else 64
    c.rect(pillar_x, 10, pillar_x + 6, h - 10, hex_rgba("#f2b705"))
    c.rect(pillar_x + 2, 10, pillar_x + 4, h - 10, hex_rgba("#f6f9ff"))

    if is_right_side:
        # Boarding doors with full candy-cane arch frame!
        for d0, d1 in [(131, 153), (222, 248)]:
            c.rect(d0, 12, d1, h - 5, hex_rgba("#121a22"))
            c.rect(d0 + 2, 16, (d0 + d1) // 2 - 1, 56, hex_rgba("#23374d"))
            c.rect((d0 + d1) // 2 + 1, 16, d1 - 2, 56, hex_rgba("#23374d"))
            c.rect(d0 + 1, h - 8, d1 - 1, h - 4, hex_rgba("#f2c12e"))
            draw_candy_frame(c, d0, 14, d1, h - 5, thick=3)

        # Clean unobstructed QROBUS logo, Santa, gifts & unit ID "63006"
        draw_qrobus_logo(c, 18, 50, scale=2)
        draw_santa_graphic(c, 174, 58)
        draw_gift_box(c, 108, 65, 12, 13, "#e02d38", "#f2c12e")
        draw_gift_box(c, 95, 69, 10, 9, "#f2b705", "#e02d38")
        c.draw_text(194, 48, "63006", hex_rgba("#ffffff"), scale=1, spacing=0)
    else:
        draw_qrobus_logo(c, 108, 54, scale=2)
        draw_santa_graphic(c, 84, 58)
        draw_gift_box(c, 14, 65, 13, 14, "#e02d38", "#f2c12e")
        draw_gift_box(c, 29, 69, 11, 10, "#19a84b", "#f4f7fa")
        draw_gift_box(c, 224, 65, 13, 13, "#f2b705", "#e02d38")
        c.draw_text(12, 47, "63006", hex_rgba("#ffffff"), scale=1, spacing=1)
        for y in range(48, h - 10):
            c.buf[y, 103:106] = hex_rgba("#d91e2a" if (y // 4) % 2 == 0 else "#f6f8fc")
            c.buf[y, 174:177] = hex_rgba("#d91e2a" if (y // 4) % 2 == 0 else "#f6f8fc")

    # Snowy roof/window-top trim from ref e2afac15
    draw_snow_trim(c, y_base=11, amp=4, freq=0.18 if is_right_side else 0.21)

    c.add_ps1_dither(strength=3)
    c.add_grime_bottom(height_px=11, strength=0.22)
    name = "Tex_QroBus_Right" if is_right_side else "Tex_QroBus_Left"
    return c.to_blender_image(name)


def build_rear_texture() -> bpy.types.Image:
    w, h = 128, 128
    c = PixelCanvas(w, h, hex_rgba("#1494eb"))

    draw_snow_trim(c, y_base=12, amp=4, freq=0.22)

    # Dark rear window with warm dusk interior hint
    c.rect(14, 20, w - 14, 58, hex_rgba("#131d28"))
    c.rect(18, 24, w - 18, 36, hex_rgba("#29425e"))
    c.rect(18, 49, w - 18, 56, hex_rgba("#6b5130"))

    # Festive green & teal center banner
    c.rect(0, 66, w, 98, hex_rgba("#1aa84b"))
    c.rect(0, 74, w, 92, hex_rgba("#1cb59b"))
    c.ring_arc(0, 98, 24, 18, hex_rgba("#e62e8a"))
    c.ring_arc(w, 98, 24, 18, hex_rgba("#f2b705"))

    # Clean unobstructed QROBUS logo + unit ID + plate
    draw_qrobus_logo(c, 28, 76, scale=2)
    c.draw_text(22, 102, "63006 - T12", hex_rgba("#f6f9ff"), scale=1, spacing=1)

    c.rect(0, 111, w, h, hex_rgba("#0d74c2"))
    c.rect(40, 112, 88, 125, hex_rgba("#f4f6f8"))
    c.rect(41, 113, 87, 115, hex_rgba("#e62e8a"))
    c.draw_text(44, 116, "S56786T", hex_rgba("#181d24"), scale=1, spacing=0)

    c.add_ps1_dither(strength=3)
    c.add_grime_bottom(height_px=12, strength=0.22)
    return c.to_blender_image("Tex_QroBus_Rear")


def build_front_route_texture() -> bpy.types.Image:
    w, h = 128, 64
    c = PixelCanvas(w, h, hex_rgba("#f6f8fc"))
    c.rect(0, 0, w, 4, hex_rgba("#1a2029"))
    c.rect(0, h - 4, w, h, hex_rgba("#1a2029"))
    c.rect(0, 0, 4, h, hex_rgba("#1a2029"))
    c.rect(w - 4, 0, w, h, hex_rgba("#1a2029"))
    c.draw_text(10, 13, "T12", hex_rgba("#10141a"), scale=5, spacing=1)
    c.rect(98, 12, 120, 26, hex_rgba("#f26522"))
    c.rect(98, 30, 120, 50, hex_rgba("#d8dee8"))
    return c.to_blender_image("Tex_Route_T12")


def build_plate_texture() -> bpy.types.Image:
    w, h = 128, 48
    c = PixelCanvas(w, h, hex_rgba("#f2f4f7"))
    c.rect(0, 0, w, 7, hex_rgba("#1494eb"))
    c.rect(2, 2, w - 2, h - 2, hex_rgba("#eef1f5"))
    c.rect(0, 0, w, 2, hex_rgba("#1c222a"))
    c.rect(0, h - 2, w, h, hex_rgba("#1c222a"))
    c.rect(0, 0, 2, h, hex_rgba("#1c222a"))
    c.rect(w - 2, 0, w, h, hex_rgba("#1c222a"))
    c.rect(8, 5, w - 8, 9, hex_rgba("#e62e8a"))
    c.draw_text(10, 16, "S-56786-T", hex_rgba("#171c22"), scale=2, spacing=1)
    return c.to_blender_image("Tex_Plate")


def build_fur_texture() -> bpy.types.Image:
    w, h = 64, 64
    c = PixelCanvas(w, h, hex_rgba("#f8f5f2"))
    rng = np.random.default_rng(107)
    # Soft warm-white cotton dither so fur reads bright & fluffy (never muddy grey!)
    n = rng.integers(-10, 6, size=(h // 2, w // 2), dtype=np.int16)
    n = np.repeat(np.repeat(n, 2, axis=0), 2, axis=1)
    c.buf[:, :, 0] = np.clip(248 + n, 224, 255).astype(np.uint8)
    c.buf[:, :, 1] = np.clip(245 + n, 220, 255).astype(np.uint8)
    c.buf[:, :, 2] = np.clip(246 + n // 2, 225, 255).astype(np.uint8)
    return c.to_blender_image("Tex_SantaFur")


def build_wheel_texture() -> bpy.types.Image:
    w, h = 64, 64
    c = PixelCanvas(w, h, hex_rgba("#181b20"))
    c.circle(32, 32, 29, hex_rgba("#22262d"), r_inner=23)
    c.circle(32, 32, 19, hex_rgba("#ccd4dd"), r_inner=9)
    c.circle(32, 32, 16, hex_rgba("#8e98a6"), r_inner=13)
    c.circle(32, 32, 9, hex_rgba("#262b33"))
    for i in range(8):
        ang = i * math.pi * 0.25
        c.circle(32 + math.cos(ang) * 11.5, 32 + math.sin(ang) * 11.5, 1.8, hex_rgba("#1a1e24"))
    c.add_ps1_dither(strength=2)
    return c.to_blender_image("Tex_Wheel")


# ---------------------------------------------------------------------------
# Material helpers (PS1 Nearest/Closest filtering + glTF friendly PBR)
# ---------------------------------------------------------------------------

def make_mat(
    name: str,
    base_color: tuple[float, float, float, float] = (1, 1, 1, 1),
    roughness: float = 0.72,
    metallic: float = 0.0,
    image: bpy.types.Image | None = None,
    emissive: tuple[float, float, float] | None = None,
    emissive_strength: float = 0.0,
    emissive_from_image: bool = False,
) -> bpy.types.Material:
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    out.location = (420, 0)

    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.location = (120, 0)
    bsdf.inputs["Base Color"].default_value = base_color
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic

    if image is not None:
        tex = nt.nodes.new("ShaderNodeTexImage")
        tex.location = (-260, 120)
        tex.image = image
        tex.interpolation = "Closest"  # Exports glTF NEAREST filter!
        nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
        if emissive_from_image:
            nt.links.new(tex.outputs["Color"], bsdf.inputs["Emission Color"])
            bsdf.inputs["Emission Strength"].default_value = emissive_strength

    if emissive is not None and not emissive_from_image:
        bsdf.inputs["Emission Color"].default_value = (*emissive, 1.0)
        bsdf.inputs["Emission Strength"].default_value = emissive_strength

    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return mat


def assign_material(obj: bpy.types.Object, mat: bpy.types.Material):
    if obj.data.materials:
        obj.data.materials[0] = mat
    else:
        obj.data.materials.append(mat)


def add_box(
    name: str,
    size: tuple[float, float, float],
    loc: tuple[float, float, float],
    mat: bpy.types.Material,
    rot: tuple[float, float, float] = (0, 0, 0),
    collector: list[bpy.types.Object] | None = None,
) -> bpy.types.Object:
    mesh = bpy.data.meshes.new(name + "_Mesh")
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:
        v.co.x *= size[0]
        v.co.y *= size[1]
        v.co.z *= size[2]
    uv_layer = bm.loops.layers.uv.new("UVMap")
    for f in bm.faces:
        n = f.normal
        for loop in f.loops:
            co = loop.vert.co
            if abs(n.x) > 0.5:
                u, v = co.y / max(1e-4, size[1]) + 0.5, co.z / max(1e-4, size[2]) + 0.5
            elif abs(n.y) > 0.5:
                u, v = co.x / max(1e-4, size[0]) + 0.5, co.z / max(1e-4, size[2]) + 0.5
            else:
                u, v = co.x / max(1e-4, size[0]) + 0.5, co.y / max(1e-4, size[1]) + 0.5
            loop[uv_layer].uv = (u, v)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = loc
    obj.rotation_euler = rot
    bpy.context.collection.objects.link(obj)
    assign_material(obj, mat)
    if collector is not None:
        collector.append(obj)
    return obj


def add_uv_plane(
    name: str,
    width: float,
    height: float,
    loc: tuple[float, float, float],
    rot: tuple[float, float, float],
    mat: bpy.types.Material,
    collector: list[bpy.types.Object] | None = None,
) -> bpy.types.Object:
    mesh = bpy.data.meshes.new(name + "_Mesh")
    hw, hh = width * 0.5, height * 0.5
    # Local face normal points along -Y (so rot=(x, 0, pi) faces +Y forward!)
    verts = [(-hw, 0, -hh), (hw, 0, -hh), (hw, 0, hh), (-hw, 0, hh)]
    faces = [(0, 1, 2, 3)]
    mesh.from_pydata(verts, [], faces)
    uv_layer = mesh.uv_layers.new(name="UVMap")
    uvs = [(0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0)]
    for i, uv in enumerate(uvs):
        uv_layer.data[i].uv = uv
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = loc
    obj.rotation_euler = rot
    bpy.context.collection.objects.link(obj)
    assign_material(obj, mat)
    if collector is not None:
        collector.append(obj)
    return obj


def add_tube_strip(
    name: str,
    points: list[tuple[float, float, float]],
    radius: float,
    mat: bpy.types.Material,
    closed: bool = False,
    sides: int = 4,
    collector: list[bpy.types.Object] | None = None,
) -> bpy.types.Object:
    bm = bmesh.new()
    pts = [Vector(p) for p in points]
    n = len(pts)
    rings = []
    for i, p in enumerate(pts):
        if closed:
            tangent = (pts[(i + 1) % n] - pts[(i - 1) % n]).normalized()
        elif i == 0:
            tangent = (pts[1] - pts[0]).normalized()
        elif i == n - 1:
            tangent = (pts[-1] - pts[-2]).normalized()
        else:
            tangent = (pts[i + 1] - pts[i - 1]).normalized()
        if tangent.length < 1e-6:
            tangent = Vector((0, 1, 0))
        up_ref = Vector((0, 0, 1)) if abs(tangent.z) < 0.9 else Vector((1, 0, 0))
        side_a = tangent.cross(up_ref).normalized()
        side_b = tangent.cross(side_a).normalized()
        ring = []
        for s in range(sides):
            ang = s * (2.0 * math.pi / sides) + math.pi * 0.25
            ring.append(bm.verts.new(p + side_a * (math.cos(ang) * radius) + side_b * (math.sin(ang) * radius)))
        rings.append(ring)

    seg_count = n if closed else n - 1
    for i in range(seg_count):
        r0 = rings[i]
        r1 = rings[(i + 1) % n]
        for s in range(sides):
            s1 = (s + 1) % sides
            bm.faces.new((r0[s], r0[s1], r1[s1], r1[s]))
    if not closed:
        bm.faces.new(rings[0][::-1])
        bm.faces.new(rings[-1])

    uv_layer = bm.loops.layers.uv.new("UVMap")
    for f in bm.faces:
        for lp in f.loops:
            lp[uv_layer].uv = (0.5, 0.5)

    mesh = bpy.data.meshes.new(name + "_Mesh")
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    assign_material(obj, mat)
    if collector is not None:
        collector.append(obj)
    return obj


# ---------------------------------------------------------------------------
# Hero bus body geometry (authentic rounded Urbanuss Pluss silhouette!)
# ---------------------------------------------------------------------------

SIDE_PROFILE = [
    (-4.52, 0.44),   # 0 rear lower bumper
    (4.32, 0.44),    # 1 front lower skirt
    (4.62, 0.56),    # 2 front bumper chin
    (4.70, 0.96),    # 3 front smile nose
    (4.64, 1.56),    # 4 lower windshield sill
    (4.46, 2.38),    # 5 mid windshield (swept back!)
    (4.18, 2.98),    # 6 upper windshield
    (3.78, 3.24),    # 7 front roof brow crest
    (2.50, 3.30),    # 8 subtle Urbanuss front hump
    (0.60, 3.26),    # 9 mid roof dip
    (-3.95, 3.23),   # 10 rear roof
    (-4.48, 3.12),   # 11 rear upper bevel
    (-4.66, 2.66),   # 12 rear upper shoulder
    (-4.68, 0.72),   # 13 rear vertical tail
]


def outer_profile_pt(y: float, z: float, x_sign: float) -> tuple[float, float, float]:
    """Match the exact outer shell coordinates so LED strips hug the bus seamlessly!"""
    z_center = 1.86
    taper_z = 0.96 if z > 3.0 else 1.0
    yy = y * 0.985
    zz = z_center + (z - z_center) * 0.955 * taper_z
    xx = x_sign * BUS_HALF_W
    if z > 2.4:
        xx *= 1.0 - 0.035 * ((z - 2.4) / 0.9)
    if y > 4.35:
        xx *= 0.97
    return (xx, yy, zz)


def build_bus_shell(
    mat_blue: bpy.types.Material,
    mat_right: bpy.types.Material,
    mat_left: bpy.types.Material,
    mat_rear: bpy.types.Material,
    mat_dark: bpy.types.Material,
) -> bpy.types.Object:
    bm = bmesh.new()
    hw = BUS_HALF_W
    slices = [-hw, -hw + 0.14, hw - 0.14, hw]
    z_center = 1.86

    rings = []
    for x_pos in slices:
        ring = []
        is_outer = abs(x_pos) > hw - 0.01
        for y, z in SIDE_PROFILE:
            taper_z = 0.96 if (is_outer and z > 3.0) else 1.0
            yy = y * (0.985 if is_outer else 1.0)
            zz = z_center + (z - z_center) * (0.955 if is_outer else 1.0) * taper_z
            xx = x_pos
            if z > 2.4:
                xx *= 1.0 - 0.035 * ((z - 2.4) / 0.9)
            if y > 4.35:
                xx *= 0.97
            ring.append(bm.verts.new((xx, yy, zz)))
        rings.append(ring)

    np_ = len(SIDE_PROFILE)
    for si in range(len(slices) - 1):
        r0, r1 = rings[si], rings[si + 1]
        for i in range(np_):
            i1 = (i + 1) % np_
            bm.faces.new((r0[i], r1[i], r1[i1], r0[i1]))
    bm.faces.new(rings[0][::-1])
    bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    uv_layer = bm.loops.layers.uv.new("UVMap")
    y_min = min(p[0] for p in SIDE_PROFILE)
    y_max = max(p[0] for p in SIDE_PROFILE)
    z_min = min(p[1] for p in SIDE_PROFILE)
    z_max = max(p[1] for p in SIDE_PROFILE)

    for f in bm.faces:
        n = f.normal
        c = f.calc_center_median()
        if n.z < -0.65:
            f.material_index = 4
            for loop in f.loops:
                loop[uv_layer].uv = (0.5, 0.5)
        elif n.x > 0.72 and c.x > hw - 0.10:
            f.material_index = 1
            for loop in f.loops:
                u = (loop.vert.co.y - y_min) / (y_max - y_min)
                v = (loop.vert.co.z - z_min) / (z_max - z_min)
                loop[uv_layer].uv = (max(0.0, min(1.0, u)), max(0.0, min(1.0, v)))
        elif n.x < -0.72 and c.x < -hw + 0.10:
            f.material_index = 2
            for loop in f.loops:
                u = 1.0 - (loop.vert.co.y - y_min) / (y_max - y_min)
                v = (loop.vert.co.z - z_min) / (z_max - z_min)
                loop[uv_layer].uv = (max(0.0, min(1.0, u)), max(0.0, min(1.0, v)))
        elif n.y < -0.75 and 0.65 < c.z < 3.05:
            # Rear panel viewed from -Y looking +Y: left is -X (u=0), right is +X (u=1)!
            f.material_index = 3
            for loop in f.loops:
                u = (loop.vert.co.x + hw) / (2.0 * hw)
                v = (loop.vert.co.z - 0.65) / (3.05 - 0.65)
                loop[uv_layer].uv = (max(0.0, min(1.0, u)), max(0.0, min(1.0, v)))
        else:
            f.material_index = 0
            for loop in f.loops:
                loop[uv_layer].uv = ((loop.vert.co.x + hw) / (2.0 * hw), (loop.vert.co.y - y_min) / (y_max - y_min))

    mesh = bpy.data.meshes.new("BusBody_Mesh")
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new("BusBody", mesh)
    bpy.context.collection.objects.link(obj)
    for m in (mat_blue, mat_right, mat_left, mat_rear, mat_dark):
        obj.data.materials.append(m)
    return obj


def build_front_features(mats: dict[str, bpy.types.Material], parts: list[bpy.types.Object]):
    # Curved panoramic dark windshield on front slope (+Y)
    bm = bmesh.new()
    ws_rows = [
        (4.65, 1.56, 1.06),
        (4.53, 2.08, 1.08),
        (4.42, 2.52, 1.05),
        (4.24, 2.94, 0.99),
    ]
    cols = 4
    grid = []
    for y, z, hw in ws_rows:
        row = []
        for ci in range(cols + 1):
            t = (ci / cols) * 2.0 - 1.0
            row.append(bm.verts.new((t * hw, y + 0.09 * (1.0 - t * t), z)))
        grid.append(row)
    for ri in range(len(grid) - 1):
        for ci in range(cols):
            bm.faces.new((grid[ri][ci], grid[ri][ci + 1], grid[ri + 1][ci + 1], grid[ri + 1][ci]))
    uv_layer = bm.loops.layers.uv.new("UVMap")
    for f in bm.faces:
        for lp in f.loops:
            lp[uv_layer].uv = (lp.vert.co.x * 0.45 + 0.5, (lp.vert.co.z - 1.5) * 0.7)
    mesh = bpy.data.meshes.new("Windshield_Mesh")
    bm.to_mesh(mesh)
    bm.free()
    ws = bpy.data.objects.new("Windshield", mesh)
    bpy.context.collection.objects.link(ws)
    assign_material(ws, mats["glass"])
    parts.append(ws)

    # A-pillar rubber surround frames
    for sx in [-1.0, 1.0]:
        add_tube_strip(
            f"APillar_{'R' if sx > 0 else 'L'}",
            [(sx * 1.12, 4.64, 1.54), (sx * 1.13, 4.51, 2.15), (sx * 1.05, 4.25, 2.94)],
            0.052,
            mats["dark"],
            collector=parts,
        )

    # Twin windshield wipers
    for idx, wx in enumerate([-0.40, 0.40]):
        add_box(
            f"Wiper_{idx}",
            (0.04, 0.03, 0.90),
            (wx, 4.61, 2.24),
            mats["dark"],
            rot=(0.24, -0.20 if idx == 0 else 0.20, 0.0),
            collector=parts,
        )

    # Upper corner illuminated "T12" route placard (passenger side = +X, exact match to ref e2afac15!)
    # Tilted strictly backward to match windshield rake (zero sideways skew!) and pushed proud so zero clip.
    add_uv_plane(
        "RouteSign_T12",
        width=0.60,
        height=0.30,
        loc=(0.60, 4.46, 2.66),
        rot=(-0.34, 0.0, math.pi),
        mat=mats["route_sign"],
        collector=parts,
    )

    # Charming Santa-hatted low-poly driver silhouette behind wheel (left side = -X!)
    add_box("Driver_Torso", (0.34, 0.20, 0.40), (-0.54, 4.26, 1.88), mats["driver_shirt"], collector=parts)
    add_box("Driver_Head", (0.20, 0.20, 0.22), (-0.54, 4.26, 2.20), mats["driver_skin"], collector=parts)
    add_box("Driver_Hat", (0.23, 0.23, 0.12), (-0.54, 4.26, 2.34), mats["santa_red"], collector=parts)

    # Both front headlights & amber corner fog lamps pushed cleanly outside the beard!
    for sx in [-1.0, 1.0]:
        tag = "R" if sx > 0 else "L"
        add_box(
            f"HL_Bezel_{tag}",
            (0.46, 0.10, 0.20),
            (sx * 0.94, 4.66, 0.87),
            mats["dark"],
            rot=(0.0, -sx * 0.18, sx * 0.16),
            collector=parts,
        )
        add_box(
            f"Headlight_{tag}",
            (0.36, 0.09, 0.11),
            (sx * 0.94, 4.71, 0.88),
            mats["headlight"],
            rot=(0.0, -sx * 0.18, sx * 0.16),
            collector=parts,
        )
        add_box(
            f"FogLight_{tag}",
            (0.14, 0.08, 0.10),
            (sx * 0.96, 4.64, 0.62),
            mats["amber"],
            rot=(0.0, 0.0, sx * 0.14),
            collector=parts,
        )
        for ci, cz in enumerate([3.02, 2.90]):
            add_box(
                f"Clearance_{tag}_{ci}",
                (0.08, 0.07, 0.07),
                (sx * 1.02, 4.22 + ci * 0.10, cz),
                mats["amber"],
                collector=parts,
            )

    # Front Querétaro license plate "S-56786-T"
    add_uv_plane(
        "Plate_Front",
        width=0.46,
        height=0.17,
        loc=(0.0, 4.72, 0.59),
        rot=(-0.10, 0.0, math.pi),
        mat=mats["plate"],
        collector=parts,
    )

    # Tall transit side mirrors
    for sx in [-1.0, 1.0]:
        tag = "R" if sx > 0 else "L"
        add_box(f"MirrorArm_{tag}", (0.28, 0.06, 0.06), (sx * 1.32, 4.44, 2.48), mats["dark"], collector=parts)
        add_box(f"Mirror_{tag}", (0.09, 0.16, 0.42), (sx * 1.44, 4.46, 2.26), mats["dark"], collector=parts)

    # Rear vertical taillight bars & upper amber markers
    for sx in [-1.0, 1.0]:
        tag = "R" if sx > 0 else "L"
        add_box(f"Taillight_{tag}", (0.18, 0.08, 0.56), (sx * 1.08, -4.69, 1.18), mats["taillight"], collector=parts)
        add_box(f"RearAmber_{tag}", (0.12, 0.07, 0.12), (sx * 1.06, -4.63, 2.86), mats["amber"], collector=parts)

    # Roof A/C pod
    add_box("Roof_AC_Pod", (1.66, 3.05, 0.24), (0.0, 0.35, 3.37), mats["ac_white"], collector=parts)
    add_box("Roof_AC_Vent", (1.08, 2.15, 0.05), (0.0, 0.35, 3.50), mats["dark"], collector=parts)


def build_santa_decorations(mats: dict[str, bpy.types.Material], parts: list[bpy.types.Object]):
    """Hero Christmas QroBus decorations directly inspired by e2afac15-6aa4-4115-91b9-c44b56f0e068.JPG!"""

    # --- 1. Giant Santa Hat hugging the upper windshield brow ---
    brim_pts = [
        (-1.18, 4.22, 2.94),
        (-0.84, 4.31, 3.02),
        (-0.42, 4.35, 2.97),
        (0.00, 4.37, 3.04),
        (0.42, 4.35, 2.97),
        (0.84, 4.31, 3.02),
        (1.18, 4.22, 2.94),
    ]
    bm_brim = bmesh.new()
    front_top, front_bot, back_top, back_bot = [], [], [], []
    for i, (x, y, z) in enumerate(brim_pts):
        scallop = 0.045 if i % 2 == 1 else -0.015
        front_top.append(bm_brim.verts.new((x, y + 0.19, z + 0.14)))
        front_bot.append(bm_brim.verts.new((x, y + 0.17, z - 0.13 - scallop)))
        back_top.append(bm_brim.verts.new((x, y - 0.14, z + 0.18)))
        back_bot.append(bm_brim.verts.new((x, y - 0.14, z - 0.08)))
    for i in range(len(brim_pts) - 1):
        bm_brim.faces.new((front_bot[i], front_bot[i + 1], front_top[i + 1], front_top[i]))
        bm_brim.faces.new((front_top[i], front_top[i + 1], back_top[i + 1], back_top[i]))
        bm_brim.faces.new((back_bot[i], back_bot[i + 1], front_bot[i + 1], front_bot[i]))
        bm_brim.faces.new((back_top[i], back_top[i + 1], back_bot[i + 1], back_bot[i]))
    bm_brim.faces.new((back_bot[0], front_bot[0], front_top[0], back_top[0]))
    bm_brim.faces.new((front_bot[-1], back_bot[-1], back_top[-1], front_top[-1]))
    bmesh.ops.recalc_face_normals(bm_brim, faces=bm_brim.faces)
    uv = bm_brim.loops.layers.uv.new("UVMap")
    for f in bm_brim.faces:
        for lp in f.loops:
            lp[uv].uv = (lp.vert.co.x * 0.5 + 0.5, lp.vert.co.z * 0.8)
    m_brim = bpy.data.meshes.new("SantaHat_Brim_Mesh")
    bm_brim.to_mesh(m_brim)
    bm_brim.free()
    o_brim = bpy.data.objects.new("SantaHat_Brim", m_brim)
    bpy.context.collection.objects.link(o_brim)
    assign_material(o_brim, mats["santa_fur"])
    parts.append(o_brim)

    # Full sculpted red Santa hat cap (iconic asymmetric floppy curve drooping rightward to pom-pom!)
    cap_outline = [
        (-1.10, 3.10),
        (-1.00, 3.38),
        (-0.62, 3.68),
        (-0.08, 3.86),
        (0.48, 3.92),
        (0.92, 3.74),
        (1.06, 3.42),
        (0.84, 3.24),
        (0.32, 3.18),
        (-0.52, 3.12),
    ]
    bm_cap = bmesh.new()
    cf, cb = [], []
    for x, z in cap_outline:
        bow = 0.08 * (1.0 - (x / 1.15) ** 2)
        cf.append(bm_cap.verts.new((x, 4.30 + bow, z)))
        cb.append(bm_cap.verts.new((x * 0.94, 3.84, z - 0.04)))
    nc = len(cap_outline)
    bm_cap.faces.new(cf)
    bm_cap.faces.new(cb[::-1])
    for i in range(nc):
        i1 = (i + 1) % nc
        bm_cap.faces.new((cb[i], cb[i1], cf[i1], cf[i]))
    bmesh.ops.recalc_face_normals(bm_cap, faces=bm_cap.faces)
    uv = bm_cap.loops.layers.uv.new("UVMap")
    for f in bm_cap.faces:
        for lp in f.loops:
            lp[uv].uv = (lp.vert.co.x * 0.5 + 0.5, (lp.vert.co.z - 3.1) * 1.1)
    m_cap = bpy.data.meshes.new("SantaHat_Cap_Mesh")
    bm_cap.to_mesh(m_cap)
    bm_cap.free()
    o_cap = bpy.data.objects.new("SantaHat_Cap", m_cap)
    bpy.context.collection.objects.link(o_cap)
    assign_material(o_cap, mats["santa_red"])
    parts.append(o_cap)

    # Big fluffy white pom-pom at floppy right tip (+X, matching ref e2afac15!)
    bm_pom = bmesh.new()
    bmesh.ops.create_icosphere(bm_pom, subdivisions=1, radius=0.22)
    uv = bm_pom.loops.layers.uv.new("UVMap")
    for f in bm_pom.faces:
        for lp in f.loops:
            lp[uv].uv = (0.5 + lp.vert.co.x * 1.5, 0.5 + lp.vert.co.z * 1.5)
    m_pom = bpy.data.meshes.new("SantaHat_PomPom_Mesh")
    bm_pom.to_mesh(m_pom)
    bm_pom.free()
    o_pom = bpy.data.objects.new("SantaHat_PomPom", m_pom)
    o_pom.location = (1.02, 4.24, 3.22)
    bpy.context.collection.objects.link(o_pom)
    assign_material(o_pom, mats["santa_fur"])
    parts.append(o_pom)

    # --- 2. Giant Santa Beard + Sweeping Mustache + Glossy Red Nose ---
    beard_outline = [
        (-0.84, 1.44),
        (-0.68, 1.12),
        (-0.40, 0.88),
        (0.00, 0.78),
        (0.40, 0.88),
        (0.68, 1.12),
        (0.84, 1.44),
        (0.42, 1.54),
        (0.00, 1.56),
        (-0.42, 1.54),
    ]
    bm_b = bmesh.new()
    fv, bv = [], []
    for x, z in beard_outline:
        bow = 0.08 * (1.0 - (x / 0.92) ** 2)
        fv.append(bm_b.verts.new((x, 4.78 + bow, z)))
        bv.append(bm_b.verts.new((x, 4.62 + bow * 0.5, z)))
    nb = len(beard_outline)
    bm_b.faces.new(fv)
    bm_b.faces.new(bv[::-1])
    for i in range(nb):
        i1 = (i + 1) % nb
        bm_b.faces.new((bv[i], bv[i1], fv[i1], fv[i]))
    bmesh.ops.recalc_face_normals(bm_b, faces=bm_b.faces)
    uv = bm_b.loops.layers.uv.new("UVMap")
    for f in bm_b.faces:
        for lp in f.loops:
            lp[uv].uv = (lp.vert.co.x * 0.6 + 0.5, (lp.vert.co.z - 0.75) * 1.1)
    m_beard = bpy.data.meshes.new("Santa_Beard_Mesh")
    bm_b.to_mesh(m_beard)
    bm_b.free()
    o_beard = bpy.data.objects.new("Santa_Beard", m_beard)
    bpy.context.collection.objects.link(o_beard)
    assign_material(o_beard, mats["santa_fur"])
    parts.append(o_beard)

    # Twin sculpted mustache wings arching outward & down
    r_led = 0.022
    for sx in [-1.0, 1.0]:
        tag = "R" if sx > 0 else "L"
        pts_m = [
            (sx * 0.09, 4.86, 1.48),
            (sx * 0.40, 4.85, 1.57),
            (sx * 0.74, 4.79, 1.45),
            (sx * 0.96, 4.70, 1.24),
        ]
        add_tube_strip(f"Santa_Mustache_{tag}", pts_m, 0.13, mats["santa_fur"], sides=6, collector=parts)
        # Glowing LED ridge along upper mustache arch (iconic ref e2afac15 detail!)
        add_tube_strip(
            f"LED_Mustache_{tag}",
            [(x, y + 0.10, z + 0.06) for x, y, z in pts_m],
            r_led * 0.9,
            mats["xmas_lights"],
            collector=parts,
        )

    # Bright chunky red nose dead center!
    bm_n = bmesh.new()
    bmesh.ops.create_icosphere(bm_n, subdivisions=1, radius=0.145)
    uv = bm_n.loops.layers.uv.new("UVMap")
    for f in bm_n.faces:
        for lp in f.loops:
            lp[uv].uv = (0.5, 0.5)
    m_nose = bpy.data.meshes.new("Santa_Nose_Mesh")
    bm_n.to_mesh(m_nose)
    bm_n.free()
    o_nose = bpy.data.objects.new("Santa_Nose", m_nose)
    o_nose.location = (0.0, 4.94, 1.48)
    bpy.context.collection.objects.link(o_nose)
    assign_material(o_nose, mats["santa_red"])
    parts.append(o_nose)

    # --- 3. Tightly-Fitted Golden-Warm LED Rope Lights (Mat_XmasLights!) ---
    # Santa hat brim & exact cap contour outline (ZERO floating gap!)
    add_tube_strip(
        "LED_HatBrim",
        [(x, y + 0.21, z - 0.15 - (0.045 if i % 2 == 1 else -0.015)) for i, (x, y, z) in enumerate(brim_pts)],
        r_led,
        mats["xmas_lights"],
        collector=parts,
    )
    add_tube_strip(
        "LED_HatCrest",
        [(x, 4.33 + 0.08 * (1.0 - (x / 1.15) ** 2), z) for x, z in cap_outline[:8]],
        r_led,
        mats["xmas_lights"],
        collector=parts,
    )
    # Beard exact outline
    add_tube_strip(
        "LED_BeardOutline",
        [(x, 4.81 + 0.08 * (1.0 - (x / 0.92) ** 2), z) for x, z in beard_outline],
        r_led,
        mats["xmas_lights"],
        closed=True,
        collector=parts,
    )
    # Front bumper smile rope light hugging front bumper chin
    add_tube_strip(
        "LED_FrontBumper",
        [(-1.12, 4.58, 0.53), (-0.56, 4.65, 0.52), (0.0, 4.68, 0.51), (0.56, 4.65, 0.52), (1.12, 4.58, 0.53)],
        r_led,
        mats["xmas_lights"],
        collector=parts,
    )

    # Roofline & skirt LED strips computed directly from outer shell coords!
    for sx in [-1.0, 1.0]:
        tag = "R" if sx > 0 else "L"
        roof_pts = [outer_profile_pt(y, z, sx) for (y, z) in [(4.18, 2.98), (3.78, 3.24), (2.50, 3.30), (0.60, 3.26), (-3.95, 3.23), (-4.48, 3.12)]]
        add_tube_strip(
            f"LED_Roof_{tag}",
            [(x + sx * 0.025, y, z + 0.015) for (x, y, z) in roof_pts],
            r_led,
            mats["xmas_lights"],
            collector=parts,
        )
        # Split skirt LEDs so they NEVER cut horizontally across the wheels!
        for seg_name, y0, y1 in [("FrontLip", 3.55, 4.25), ("MidSkirt", -1.78, 1.98), ("RearLip", -4.45, -3.32)]:
            p0 = outer_profile_pt(y0, 0.48, sx)
            p1 = outer_profile_pt(y1, 0.48, sx)
            add_tube_strip(
                f"LED_{seg_name}_{tag}",
                [(p0[0] + sx * 0.022, p0[1], p0[2]), (p1[0] + sx * 0.022, p1[1], p1[2])],
                r_led,
                mats["xmas_lights"],
                collector=parts,
            )
        # Front A-pillar glowing edge hugging body cheek
        edge_pts = [outer_profile_pt(y, z, sx) for (y, z) in [(4.56, 0.62), (4.62, 1.54), (4.45, 2.38), (4.18, 2.98)]]
        add_tube_strip(
            f"LED_FrontEdge_{tag}",
            [(x + sx * 0.022, y + 0.025, z) for (x, y, z) in edge_pts],
            r_led,
            mats["xmas_lights"],
            collector=parts,
        )

    # Rear crown & bumper LED outline hugging exact rounded rear silhouette!
    add_tube_strip(
        "LED_RearFrame",
        [
            (-1.14, -4.60, 2.99),
            (0.0, -4.61, 3.06),
            (1.14, -4.60, 2.99),
            (1.22, -4.64, 2.66),
            (1.22, -4.64, 0.68),
            (0.0, -4.64, 0.56),
            (-1.22, -4.64, 0.68),
            (-1.22, -4.64, 2.66),
        ],
        r_led,
        mats["xmas_lights"],
        closed=True,
        collector=parts,
    )

    # Rear Christmas Wreath centered cleanly INSIDE the rear window frame (zero overlap on QroBus logo!)
    wreath_pts = []
    for i in range(12):
        ang = i * (2.0 * math.pi / 12)
        wreath_pts.append((math.cos(ang) * 0.30, -4.70, 2.18 + math.sin(ang) * 0.30))
    add_tube_strip("Rear_Wreath", wreath_pts, 0.072, mats["wreath"], closed=True, sides=5, collector=parts)
    add_box("Rear_Wreath_Bow", (0.24, 0.08, 0.12), (0.0, -4.74, 1.88), mats["santa_red"], collector=parts)

    # Multi-color Christmas accent bulbs tucked along both roofline eaves
    bulb_mats = [mats["bulb_red"], mats["bulb_gold"], mats["bulb_green"]]
    for sx in [-1.0, 1.0]:
        tag = "R" if sx > 0 else "L"
        for bi, by in enumerate(np.linspace(-3.9, 3.3, 9)):
            px, py, pz = outer_profile_pt(float(by), 3.16, sx)
            add_box(
                f"Bulb_{tag}_{bi}",
                (0.065, 0.065, 0.065),
                (px + sx * 0.032, py, pz),
                bulb_mats[bi % len(bulb_mats)],
                collector=parts,
            )


def build_wheel(
    name: str,
    loc: tuple[float, float, float],
    mat_tire: bpy.types.Material,
    mat_rim: bpy.types.Material,
    parent: bpy.types.Object,
) -> bpy.types.Object:
    """Chunky low-poly bus wheel centered strictly at its axle origin (0, 0, 0) in local space!"""
    bm = bmesh.new()
    segs = 14
    r = WHEEL_RADIUS
    hw = WHEEL_WIDTH * 0.5
    left_ring, right_ring = [], []
    for i in range(segs):
        ang = i * (2.0 * math.pi / segs) + math.pi * 0.5  # vertex at exact -Z bottom -> minY = 0.000!
        y, z = math.cos(ang) * r, math.sin(ang) * r
        left_ring.append(bm.verts.new((-hw, y, z)))
        right_ring.append(bm.verts.new((hw, y, z)))

    for i in range(segs):
        i1 = (i + 1) % segs
        f = bm.faces.new((left_ring[i], right_ring[i], right_ring[i1], left_ring[i1]))
        f.material_index = 0
    f_l = bm.faces.new(left_ring[::-1])
    f_l.material_index = 1
    f_r = bm.faces.new(right_ring)
    f_r.material_index = 1

    uv = bm.loops.layers.uv.new("UVMap")
    for f in bm.faces:
        if f.material_index == 1:
            for lp in f.loops:
                lp[uv].uv = (lp.vert.co.y / (2.0 * r) + 0.5, lp.vert.co.z / (2.0 * r) + 0.5)
        else:
            for lp in f.loops:
                lp[uv].uv = (0.5, 0.5)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name + "_Mesh")
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(name, mesh)
    obj.location = loc
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(mat_tire)
    obj.data.materials.append(mat_rim)
    obj.parent = parent
    return obj


def join_static_body(shell: bpy.types.Object, parts: list[bpy.types.Object], parent: bpy.types.Object) -> bpy.types.Object:
    """Join all static body/decoration meshes into one clean multi-material BusBody for minimal glTF overhead!"""
    bpy.ops.object.select_all(action="DESELECT")
    shell.select_set(True)
    for o in parts:
        o.select_set(True)
    bpy.context.view_layer.objects.active = shell
    bpy.ops.object.join()
    shell.name = "BusBody"
    shell.data.name = "BusBody_Mesh"
    shell.parent = parent
    bpy.ops.object.select_all(action="DESELECT")
    return shell


# ---------------------------------------------------------------------------
# Preview rendering (dark purple dusk lighting matching ESTETICA.md!)
# ---------------------------------------------------------------------------

def render_previews(out_dir: Path) -> list[Path]:
    out_dir.mkdir(parents=True, exist_ok=True)
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE_NEXT"
    scene.eevee.taa_render_samples = 16
    scene.render.resolution_x = 960
    scene.render.resolution_y = 540
    scene.render.image_settings.file_format = "PNG"
    scene.view_settings.view_transform = (
        "AgX" if "AgX" in [i.identifier for i in scene.view_settings.bl_rna.properties["view_transform"].enum_items] else "Filmic"
    )

    world = bpy.data.worlds.new("DuskWorld")
    scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()
    bg = nt.nodes.new("ShaderNodeBackground")
    bg.inputs["Strength"].default_value = 0.85
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = 0.0
    ramp.color_ramp.elements[0].color = (0.34, 0.13, 0.22, 1.0)
    ramp.color_ramp.elements[1].position = 0.62
    ramp.color_ramp.elements[1].color = (0.06, 0.05, 0.15, 1.0)
    tc = nt.nodes.new("ShaderNodeTexCoord")
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    out_w = nt.nodes.new("ShaderNodeOutputWorld")
    nt.links.new(tc.outputs["Generated"], sep.inputs["Vector"])
    nt.links.new(sep.outputs["Z"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], bg.inputs["Color"])
    nt.links.new(bg.outputs["Background"], out_w.inputs["Surface"])

    g_mesh = bpy.data.meshes.new("PreviewGround_Mesh")
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=24.0)
    bm.to_mesh(g_mesh)
    bm.free()
    ground = bpy.data.objects.new("PreviewGround", g_mesh)
    ground.location = (0, 0, -0.002)
    bpy.context.collection.objects.link(ground)
    assign_material(ground, make_mat("PreviewGroundMat", base_color=(0.12, 0.11, 0.15, 1.0), roughness=0.94))

    def add_sun(name, color, energy, rot_deg):
        ld = bpy.data.lights.new(name, type="SUN")
        ld.color = color
        ld.energy = energy
        lo = bpy.data.objects.new(name, ld)
        lo.rotation_euler = tuple(math.radians(a) for a in rot_deg)
        bpy.context.collection.objects.link(lo)
        return lo

    lights = [
        add_sun("Key_Sunset", (1.0, 0.72, 0.46), 2.5, (62, 0, -48)),
        add_sun("Rim_Violet", (0.58, 0.50, 1.0), 1.3, (50, 0, 145)),
        add_sun("Fill_Soft", (0.90, 0.84, 1.0), 0.85, (72, 0, 20)),
    ]

    cam_data = bpy.data.cameras.new("PreviewCam")
    cam_data.lens = 38.0
    cam = bpy.data.objects.new("PreviewCam", cam_data)
    bpy.context.collection.objects.link(cam)
    scene.camera = cam

    def aim(pos, target):
        cam.location = Vector(pos)
        cam.rotation_euler = (Vector(target) - cam.location).to_track_quat("-Z", "Y").to_euler()

    shots = [
        ("qrobus_front_34.png", (7.2, 9.5, 3.15), (0.0, 0.5, 1.75)),
        ("qrobus_rear_34.png", (-7.4, -9.0, 3.35), (0.0, -0.3, 1.75)),
        ("qrobus_side.png", (12.6, 0.2, 2.00), (0.0, 0.1, 1.80)),
    ]
    paths = []
    for fname, pos, tgt in shots:
        aim(pos, tgt)
        p = out_dir / fname
        scene.render.filepath = str(p)
        bpy.ops.render.render(write_still=True)
        paths.append(p)

    bpy.data.objects.remove(ground, do_unlink=True)
    bpy.data.meshes.remove(g_mesh, do_unlink=True)
    bpy.data.objects.remove(cam, do_unlink=True)
    bpy.data.cameras.remove(cam_data, do_unlink=True)
    for lo in lights:
        ld = lo.data
        bpy.data.objects.remove(lo, do_unlink=True)
        bpy.data.lights.remove(ld, do_unlink=True)
    return paths


# ---------------------------------------------------------------------------
# Main build + stats + glTF export
# ---------------------------------------------------------------------------

def compute_stats():
    total_tris = 0
    total_verts = 0
    bb_min = Vector((1e9, 1e9, 1e9))
    bb_max = Vector((-1e9, -1e9, -1e9))
    mat_names = set()
    wheel_info = []
    mesh_names = []

    for obj in bpy.data.objects:
        if obj.type != "MESH":
            continue
        mesh_names.append(obj.name)
        mesh = obj.data
        mesh.calc_loop_triangles()
        total_tris += len(mesh.loop_triangles)
        total_verts += len(mesh.vertices)
        for m in mesh.materials:
            if m:
                mat_names.add(m.name)
        mw = obj.matrix_world
        for corner in obj.bound_box:
            wc = mw @ Vector(corner)
            bb_min.x, bb_min.y, bb_min.z = min(bb_min.x, wc.x), min(bb_min.y, wc.y), min(bb_min.z, wc.z)
            bb_max.x, bb_max.y, bb_max.z = max(bb_max.x, wc.x), max(bb_max.y, wc.y), max(bb_max.z, wc.z)
        if obj.name.startswith("Wheel_"):
            wheel_info.append((obj.name, tuple(round(v, 3) for v in obj.location)))
    return sorted(mesh_names), total_verts, total_tris, bb_min, bb_max, sorted(mat_names), sorted(wheel_info)


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)

    img_right = build_flank_texture(is_right_side=True)
    img_left = build_flank_texture(is_right_side=False)
    img_rear = build_rear_texture()
    img_t12 = build_front_route_texture()
    img_plate = build_plate_texture()
    img_fur = build_fur_texture()
    img_wheel = build_wheel_texture()

    mats = {
        "blue": make_mat("Mat_BusBlue", base_color=(0.078, 0.580, 0.922, 1.0), roughness=0.45, metallic=0.12),
        "right": make_mat("Mat_LiveryRight", roughness=0.52, image=img_right),
        "left": make_mat("Mat_LiveryLeft", roughness=0.52, image=img_left),
        "rear": make_mat("Mat_LiveryRear", roughness=0.52, image=img_rear),
        "glass": make_mat("Mat_Glass", base_color=(0.04, 0.08, 0.13, 1.0), roughness=0.14, metallic=0.25),
        "dark": make_mat("Mat_DarkMetal", base_color=(0.07, 0.08, 0.10, 1.0), roughness=0.75, metallic=0.15),
        "ac_white": make_mat("Mat_RoofAC", base_color=(0.88, 0.91, 0.95, 1.0), roughness=0.60),
        "santa_red": make_mat("Mat_SantaRed", base_color=(0.86, 0.055, 0.085, 1.0), roughness=0.70),
        "santa_fur": make_mat(
            "Mat_SantaFur",
            roughness=0.88,
            image=img_fur,
            emissive=(0.95, 0.92, 0.90),
            emissive_strength=0.12,
        ),
        "wreath": make_mat("Mat_Wreath", base_color=(0.06, 0.40, 0.15, 1.0), roughness=0.85),
        "xmas_lights": make_mat(
            "Mat_XmasLights",
            base_color=(1.0, 0.82, 0.36, 1.0),
            roughness=0.25,
            emissive=(1.0, 0.72, 0.22),
            emissive_strength=3.4,
        ),
        "bulb_red": make_mat(
            "Mat_XmasLights_Red",
            base_color=(1.0, 0.16, 0.20, 1.0),
            emissive=(1.0, 0.12, 0.16),
            emissive_strength=2.8,
        ),
        "bulb_gold": make_mat(
            "Mat_XmasLights_Gold",
            base_color=(1.0, 0.82, 0.18, 1.0),
            emissive=(1.0, 0.74, 0.12),
            emissive_strength=2.8,
        ),
        "bulb_green": make_mat(
            "Mat_XmasLights_Green",
            base_color=(0.18, 1.0, 0.42, 1.0),
            emissive=(0.12, 0.95, 0.35),
            emissive_strength=2.8,
        ),
        "headlight": make_mat(
            "Mat_Headlight",
            base_color=(1.0, 0.98, 0.92, 1.0),
            roughness=0.15,
            emissive=(1.0, 0.95, 0.82),
            emissive_strength=3.4,
        ),
        "taillight": make_mat(
            "Mat_Taillight",
            base_color=(0.94, 0.06, 0.06, 1.0),
            roughness=0.22,
            emissive=(1.0, 0.06, 0.04),
            emissive_strength=2.8,
        ),
        "amber": make_mat(
            "Mat_AmberLight",
            base_color=(1.0, 0.56, 0.08, 1.0),
            roughness=0.25,
            emissive=(1.0, 0.48, 0.04),
            emissive_strength=2.4,
        ),
        "route_sign": make_mat(
            "Mat_RouteSign",
            roughness=0.40,
            image=img_t12,
            emissive_strength=1.1,
            emissive_from_image=True,
        ),
        "plate": make_mat("Mat_Plate", roughness=0.55, image=img_plate),
        "tire": make_mat("Mat_Tire", base_color=(0.07, 0.075, 0.085, 1.0), roughness=0.92),
        "wheel_rim": make_mat("Mat_WheelRim", roughness=0.52, metallic=0.30, image=img_wheel),
        "driver_shirt": make_mat("Mat_DriverShirt", base_color=(0.56, 0.78, 0.70, 1.0), roughness=0.85),
        "driver_skin": make_mat("Mat_DriverSkin", base_color=(0.72, 0.52, 0.39, 1.0), roughness=0.85),
    }

    root = bpy.data.objects.new("QroBus_Navideno", None)
    bpy.context.collection.objects.link(root)

    shell = build_bus_shell(mats["blue"], mats["right"], mats["left"], mats["rear"], mats["dark"])
    parts: list[bpy.types.Object] = []
    build_front_features(mats, parts)
    build_santa_decorations(mats, parts)
    join_static_body(shell, parts, root)

    # Four separate named wheels centered strictly at their own axle origin!
    build_wheel("Wheel_FL", (-AXLE_X, FRONT_AXLE_Y, WHEEL_RADIUS), mats["tire"], mats["wheel_rim"], root)
    build_wheel("Wheel_FR", (AXLE_X, FRONT_AXLE_Y, WHEEL_RADIUS), mats["tire"], mats["wheel_rim"], root)
    build_wheel("Wheel_RL", (-AXLE_X, REAR_AXLE_Y, WHEEL_RADIUS), mats["tire"], mats["wheel_rim"], root)
    build_wheel("Wheel_RR", (AXLE_X, REAR_AXLE_Y, WHEEL_RADIUS), mats["tire"], mats["wheel_rim"], root)

    bpy.context.view_layer.update()
    mesh_names, verts, tris, bb_min, bb_max, mat_names, wheel_info = compute_stats()
    print("=== QroBus Navideño Stats (Blender Z-up, +Y forward) ===")
    print(f"Mesh nodes ({len(mesh_names)}): {mesh_names}")
    print(f"Verts: {verts}, Tris: {tris}")
    print(f"Blender BBox min: ({bb_min.x:.3f}, {bb_min.y:.3f}, {bb_min.z:.3f})")
    print(f"Blender BBox max: ({bb_max.x:.3f}, {bb_max.y:.3f}, {bb_max.z:.3f})")
    print(
        f"glTF    BBox min: ({bb_min.x:.3f}, {bb_min.z:.3f}, {-bb_max.y:.3f})  "
        f"max: ({bb_max.x:.3f}, {bb_max.z:.3f}, {-bb_min.y:.3f})"
    )
    print(
        f"Dimensions (W x H x L): {bb_max.x - bb_min.x:.3f} x {bb_max.z - bb_min.z:.3f} x {bb_max.y - bb_min.y:.3f} m"
    )
    print(f"Wheels (Blender loc): {wheel_info}")
    print(f"Materials ({len(mat_names)}): {mat_names}")

    OUT_GLB.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=str(OUT_GLB),
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_image_format="AUTO",
    )
    size_kb = OUT_GLB.stat().st_size / 1024.0
    print(f"Exported: {OUT_GLB} ({size_kb:.1f} KB)")

    if RENDER_PREVIEWS:
        for p in render_previews(PREVIEW_DIR):
            print(f"Preview: {p}")


if __name__ == "__main__":
    main()
