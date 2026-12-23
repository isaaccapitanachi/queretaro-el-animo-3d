"""Build the standalone Péndulo de Foucault Dome (Distrito Alameda, Querétaro)
in Blender 4.5 LTS with PS1 / soft-nostalgia aesthetic.

Outputs:
  - public/models/pendulo_dome.glb  (forward Constituyentes plaza = -Z, up = +Y, -2.0 m skirt, < 260 KB)
  - 3 dusk preview PNGs in DOME_PREVIEW_DIR.

Run headless:
  /Applications/Blender.app/Contents/MacOS/Blender --background --python scripts/blender/build_pendulo_dome.py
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
OUT_GLB = REPO_ROOT / "public" / "models" / "pendulo_dome.glb"
PREVIEW_DIR = Path(
    os.environ.get(
        "DOME_PREVIEW_DIR",
        "/Users/user/.gemini/antigravity/brain/c5c55a84-1cc2-4f3c-998b-f91363d20c70",
    )
)
RENDER_PREVIEWS = os.environ.get("DOME_SKIP_PREVIEWS", "0") != "1"

# Physical dimensions in meters (Blender Z-up, +Y forward -> glTF -Z forward)
DRUM_R = 17.0          # ~34 m diameter matching aerial refs
DRUM_H = 9.0
SKIRT_DEPTH = -2.0
UPPER_DRUM_R = 14.8
UPPER_DRUM_H = 12.6
DOME_BASE_Z = 12.1
DOME_R = 13.8
DOME_H = 12.3          # dome crown at z ≈ 24.4 m
LANTERN_R = 2.75
LANTERN_TOP_Z = 27.2

BAYER_2X2 = np.array([[0, 2], [3, 1]], dtype=np.int16) - 1


# ---------------------------------------------------------------------------
# Pure-NumPy pixel canvas helpers (zero external deps like PIL required)
# ---------------------------------------------------------------------------

def hex_rgba(h: str, a: int = 255) -> tuple[int, int, int, int]:
    h = h.lstrip("#")
    return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16), a)


class PixelCanvas:
    """Top-down pixel canvas (y=0 is top), flipped vertically for Blender UVs."""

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

    def ellipse(self, cx: float, cy: float, rx: float, ry: float, col: tuple[int, int, int, int]):
        yy, xx = np.ogrid[:self.h, :self.w]
        mask = ((xx - cx) / max(1e-4, rx)) ** 2 + ((yy - cy) / max(1e-4, ry)) ** 2 <= 1.0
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
            mask = (xx - (x0 + t * vx)) ** 2 + (yy - (y0 + t * vy)) ** 2 <= half_t2
            self.buf[mask] = col

    def add_ps1_dither(self, strength: int = 3):
        tiled = np.tile(BAYER_2X2, (self.h // 2 + 1, self.w // 2 + 1))[:self.h, :self.w]
        delta = (tiled * strength)[:, :, None]
        self.buf[:, :, :3] = np.clip(self.buf[:, :, :3].astype(np.int16) + delta, 0, 255).astype(np.uint8)

    def add_grime_bottom(self, height_px: int, strength: float = 0.25):
        for i in range(height_px):
            y = self.h - 1 - i
            if y < 0:
                break
            f = (1.0 - i / max(1, height_px)) * strength
            row = self.buf[y, :, :3].astype(np.float32)
            dust = np.array([58.0, 50.0, 44.0], dtype=np.float32)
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

    def draw_text_vertical(self, cx: int, y_bottom: int, text: str, col: tuple[int, int, int, int], scale: int = 1):
        """Draw crisp rotated-90-deg CCW vertical text going bottom -> top (matches DISTRITO ALAMEDA sign!)."""
        cy = y_bottom
        for ch in text:
            glyph = FONT_5X7.get(ch.upper(), FONT_5X7[" "])
            gw = len(glyph[0])
            for gy, row in enumerate(glyph):
                for gx, bit in enumerate(row):
                    if bit == "#":
                        # rotate 90 CCW: (gx, gy) -> (gy, -gx)
                        self.rect(
                            cx + gy * scale,
                            cy - (gx + 1) * scale,
                            cx + (gy + 1) * scale,
                            cy - gx * scale,
                            col,
                        )
            cy -= (gw + 1) * scale

    def to_blender_image(self, name: str) -> bpy.types.Image:
        img = bpy.data.images.new(name=name, width=self.w, height=self.h, alpha=True)
        flipped = np.flipud(self.buf).astype(np.float32) / 255.0
        img.pixels.foreach_set(flipped.ravel())
        img.pack()
        return img


FONT_5X7: dict[str, list[str]] = {
    " ": ["   ", "   ", "   ", "   ", "   ", "   ", "   "],
    "A": [" ### ", "#   #", "#   #", "#####", "#   #", "#   #", "#   #"],
    "D": ["#### ", "#   #", "#   #", "#   #", "#   #", "#   #", "#### "],
    "E": ["#####", "#    ", "#    ", "#### ", "#    ", "#    ", "#####"],
    "I": ["###", " # ", " # ", " # ", " # ", " # ", "###"],
    "L": ["#    ", "#    ", "#    ", "#    ", "#    ", "#    ", "#####"],
    "M": ["#   #", "## ##", "# # #", "#   #", "#   #", "#   #", "#   #"],
    "O": [" ### ", "#   #", "#   #", "#   #", "#   #", "#   #", " ### "],
    "R": ["#### ", "#   #", "#   #", "#### ", "# #  ", "#  # ", "#   #"],
    "S": [" ####", "#    ", "#    ", " ### ", "    #", "    #", "#### "],
    "T": ["#####", "  #  ", "  #  ", "  #  ", "  #  ", "  #  ", "  #  "],
}


# ---------------------------------------------------------------------------
# Crisp PS1 pixel-art textures matched directly to the 5 reference photos!
# ---------------------------------------------------------------------------

def build_drum_murals_texture() -> bpy.types.Image:
    """256×64 wrap for cylindrical lower drum: cream concrete piers + 12 colorful Mexican portrait murals."""
    w, h = 256, 64
    c = PixelCanvas(w, h, hex_rgba("#d5cec2"))

    # Upper cornice shadow band
    c.rect(0, 0, w, 6, hex_rgba("#a8a095"))
    c.rect(0, 6, w, 8, hex_rgba("#ebe6dc"))

    # 12 colorful Mexican portrait/cultural mural panels wrapping drum (refs 2.42.52 & 3.03.24!)
    palettes = [
        ("#e89a38", "#6e2c1a", "#f4d2a6", "#1e6e78"),  # warm ochre portrait
        ("#2a6f97", "#f2b705", "#e8c4a0", "#b83b5e"),  # teal sky folk
        ("#c84b68", "#e8a838", "#f4d8b4", "#2f243a"),  # magenta mural
        ("#3d8f72", "#8f2e24", "#e8c89e", "#3d2b24"),  # emerald botanical
        ("#d9702c", "#e8b43c", "#f5e2c8", "#2b3a67"),  # terracotta artisan
        ("#5e4b8b", "#f0b86e", "#f2d4ba", "#2e9698"),  # violet dusk mural
        ("#248a9c", "#d94f3d", "#f2d0a4", "#182838"),  # Querétaro cyan
        ("#d9a12b", "#6e2a24", "#f0cfb0", "#2f6b5a"),  # golden sun portrait
        ("#44749c", "#e86e48", "#f5d7bd", "#1d354d"),  # cobalt & coral
        ("#a63a50", "#f2c879", "#f0dcc4", "#283655"),  # rose & gold
        ("#2d7a64", "#f29d38", "#f4d3b0", "#4a2545"),  # jade & amber
        ("#d48a42", "#284c78", "#f2d2b6", "#b83b5e"),  # ochre & indigo
    ]
    n_panels = 12
    step = w / n_panels
    for i, (bg, acc, skin, hair) in enumerate(palettes):
        px0 = int(round(i * step)) + 2
        px1 = int(round((i + 1) * step)) - 2
        py0, py1 = 15, 49
        # Dark recessed frame
        c.rect(px0 - 1, py0 - 1, px1 + 1, py1 + 1, hex_rgba("#7c7469"))
        c.rect(px0, py0, px1, py1, hex_rgba(bg))
        # Colorful diagonal geometric folk backdrop
        c.rect(px0, py1 - 12, px1, py1, hex_rgba(acc))
        c.circle((px0 + px1) * 0.5, py0 + 13, 6.5, hex_rgba(acc))
        # Stylized warm portrait head & shoulders inside panel (hair -> skin -> eyes/mouth!)
        cx = (px0 + px1) * 0.5
        c.ellipse(cx, py0 + 13, 5.2, 5.8, hex_rgba(hair))  # hair silhouette behind
        c.ellipse(cx, py0 + 15, 3.8, 4.6, hex_rgba(skin))  # warm face in front!
        # Tiny hair bangs across top forehead
        c.rect(int(cx - 3), py0 + 9, int(cx + 4), py0 + 12, hex_rgba(hair))
        # Crisp eyes + subtle warm smile
        c.rect(int(cx - 2), py0 + 14, int(cx - 1), py0 + 15, hex_rgba("#221e1b"))
        c.rect(int(cx + 1), py0 + 14, int(cx + 2), py0 + 15, hex_rgba("#221e1b"))
        c.rect(int(cx - 1), py0 + 18, int(cx + 2), py0 + 19, hex_rgba("#9c4438"))
        # Shoulders & folk shawl/collar
        c.rect(int(cx - 6), py0 + 22, int(cx + 6), py1, hex_rgba(hair))
        c.rect(int(cx - 3), py0 + 22, int(cx + 3), py1 - 4, hex_rgba(acc))
        c.rect(int(cx - 1), py0 + 21, int(cx + 1), py0 + 23, hex_rgba(skin))

    # Ground-level concrete plinth band + subtle grime
    c.rect(0, 52, w, h, hex_rgba("#bfb8ac"))
    c.rect(0, 50, w, 52, hex_rgba("#9c958a"))
    c.add_ps1_dither(strength=3)
    c.add_grime_bottom(height_px=12, strength=0.28)
    return c.to_blender_image("Tex_DrumMurals")


def build_dome_mural_texture() -> bpy.types.Image:
    """256×128 dual/quadrant dome mural directly matching refs 2.42.52, 2.57.20 & 3.03.24!

    Longitude U mapping on Blender dome (angle from -X around +Z):
      U ≈ 0.25 -> Blender +Y (front Constituyentes side, glTF -Z): MONOCHROME Aztec stone relief!
      U ≈ 0.00/1.00 -> Blender +X (East/Estadio): TEAL-INDIGO sky + giant coral/terracotta sun & figure!
      U ≈ 0.75 -> Blender -Y (South/back): warm cobalt & ochre/terracotta horizon mural!
      U ≈ 0.50 -> Blender -X (West/plaza side): sage-green landscape + soft sky (ref 3.03.24 right edge)!
    """
    w, h = 256, 128
    c = PixelCanvas(w, h, hex_rgba("#466a8f"))

    yy, xx = np.ogrid[:h, :w]

    # Base vertical sky gradient across whole dome
    sky_t = np.clip(yy / float(h), 0.0, 1.0)
    c.buf[:, :, 0] = (180 - 95 * sky_t).astype(np.uint8)
    c.buf[:, :, 1] = (190 - 92 * sky_t).astype(np.uint8)
    c.buf[:, :, 2] = (205 - 65 * sky_t).astype(np.uint8)

    # --- Quadrant: Constituyentes FRONT (U in [0.10, 0.42] -> x in [25, 108]): monochrome Aztec relief! ---
    c.rect(24, 0, 110, h, hex_rgba("#8e9196"))
    # Soft dark charcoal gradient base
    for y in range(h):
        shade = int(78 + 56 * (1.0 - y / h))
        c.rect(26, y, 108, y + 1, (shade, shade + 2, shade + 5, 255))
    # Giant dramatic Aztec circular stone face & calendar rings (ref 3.03.24!)
    fcx, fcy = 67, 68
    c.circle(fcx, fcy, 40, hex_rgba("#2b2e33"), r_inner=33)
    c.circle(fcx, fcy, 33, hex_rgba("#b5b8bd"), r_inner=27)
    c.circle(fcx, fcy, 27, hex_rgba("#383c42"))
    # Radial calendar ticks
    for a_deg in range(0, 360, 20):
        ang = math.radians(a_deg)
        p0 = (fcx + math.cos(ang) * 28, fcy + math.sin(ang) * 28)
        p1 = (fcx + math.cos(ang) * 41, fcy + math.sin(ang) * 41)
        c.poly_line([p0, p1], 2.5, hex_rgba("#d2d5d9" if (a_deg // 20) % 2 == 0 else "#1f2226"))
    # Stylized pre-Hispanic stone face inside center disc
    c.ellipse(fcx, fcy - 4, 18, 22, hex_rgba("#c4c7cc"))
    c.ellipse(fcx, fcy - 4, 14, 17, hex_rgba("#4c5057"))
    # Eyes + brow band
    c.rect(fcx - 13, fcy - 13, fcx + 13, fcy - 9, hex_rgba("#1e2126"))
    c.rect(fcx - 10, fcy - 7, fcx - 3, fcy - 2, hex_rgba("#dadde0"))
    c.rect(fcx + 3, fcy - 7, fcx + 10, fcy - 2, hex_rgba("#dadde0"))
    c.rect(fcx - 8, fcy - 6, fcx - 5, fcy - 3, hex_rgba("#1a1c20"))
    c.rect(fcx + 5, fcy - 6, fcx + 8, fcy - 3, hex_rgba("#1a1c20"))
    # Nose bridge + geometric jaw/mouth
    c.rect(fcx - 2, fcy - 6, fcx + 2, fcy + 5, hex_rgba("#d2d5d9"))
    c.rect(fcx - 10, fcy + 7, fcx + 10, fcy + 14, hex_rgba("#1d2024"))
    c.rect(fcx - 7, fcy + 9, fcx + 7, fcy + 11, hex_rgba("#d4d7db"))
    # Stepped grecas along lower edge
    for gx in range(28, 106, 12):
        c.rect(gx, h - 18, gx + 8, h - 10, hex_rgba("#2d3036"))
        c.rect(gx + 2, h - 16, gx + 6, h - 12, hex_rgba("#bfc2c7"))

    # --- Quadrant: WEST/PLAZA (U in [0.42, 0.68] -> x in [108, 174]): sage green valley & bright sky (ref 3.03.24 right!) ---
    c.rect(108, 0, 174, 58, hex_rgba("#d2dce6"))
    c.rect(108, 58, 174, h, hex_rgba("#6c8a58"))
    for x in range(108, 174):
        hill = int(52 + 12 * math.sin(x * 0.08) + 5 * math.cos(x * 0.21))
        c.rect(x, hill, x + 1, hill + 14, hex_rgba("#8fa870"))
        c.rect(x, hill + 14, x + 1, h, hex_rgba("#526e44"))
    c.ellipse(142, 32, 18, 8, hex_rgba("#eef2f6"))

    # --- Quadrant: SOUTH + EAST (x in [174..256] wrapping cleanly to [0..24]): deep teal-indigo + giant coral/terracotta sun mural (refs 2.42.52 & 2.57.20!) ---
    def draw_teal_coral_panel(x_start: int, x_end: int):
        for y in range(h):
            t = y / h
            r = int(42 + 44 * t)
            g = int(68 + 52 * t)
            b = int(122 + 32 * t)
            c.rect(x_start, y, x_end, y + 1, (r, g, b, 255))

    draw_teal_coral_panel(174, 256)
    draw_teal_coral_panel(0, 24)
    # Huge terracotta/coral/peach arched sun halo centered at x=216 (matches iconic dome photo 2.42.52!)
    c.circle(216, 76, 36, hex_rgba("#d86f5c"))
    c.circle(216, 76, 30, hex_rgba("#e89a7a"))
    c.circle(216, 76, 22, hex_rgba("#6f5282"))
    # Stylized rising silhouette figure + arched rays inside sun
    c.ellipse(216, 86, 9, 20, hex_rgba("#38345a"))
    c.circle(216, 60, 7, hex_rgba("#e8b89a"))
    for a_deg in range(200, 345, 22):
        ang = math.radians(a_deg)
        c.poly_line(
            [(216 + math.cos(ang) * 16, 76 + math.sin(ang) * 16), (216 + math.cos(ang) * 34, 76 + math.sin(ang) * 34)],
            2.0,
            hex_rgba("#f2c8b4"),
        )
    # Glowing cyan horizon band along East edge
    c.circle(252, 84, 28, hex_rgba("#3a8fb8"))
    c.circle(4, 84, 28, hex_rgba("#3a8fb8"))
    c.circle(252, 84, 18, hex_rgba("#76c2dc"))
    c.circle(4, 84, 18, hex_rgba("#76c2dc"))

    # Subtle vertical pale concrete dome seam bands dividing murals cleanly
    for sx in (24, 108, 174):
        c.rect(sx - 1, 0, sx + 2, h, hex_rgba("#d8d3ca"))

    # White apex collar near lantern
    c.rect(0, 0, w, 10, hex_rgba("#dbd6ce"))
    c.add_ps1_dither(strength=3)
    return c.to_blender_image("Tex_DomeMural")


def build_oculus_face_texture() -> bpy.types.Image:
    """64×32 carved limestone cylindrical lantern with stylized twin eyes & face relief (ref 3.03.24!)."""
    w, h = 64, 32
    c = PixelCanvas(w, h, hex_rgba("#ccc4b8"))
    c.rect(0, 0, w, 4, hex_rgba("#eae5dc"))
    c.rect(0, h - 4, w, h, hex_rgba("#9b948a"))
    for cx in (16, 48):
        # Stylized carved eye-face relief motif
        c.rect(cx - 10, 6, cx + 10, 26, hex_rgba("#b8afa2"))
        c.rect(cx - 9, 8, cx + 9, 10, hex_rgba("#6e665c"))
        c.ellipse(cx - 4, 14, 3.2, 2.2, hex_rgba("#eae5dc"))
        c.ellipse(cx + 4, 14, 3.2, 2.2, hex_rgba("#eae5dc"))
        c.circle(cx - 4, 14, 1.3, hex_rgba("#34302b"))
        c.circle(cx + 4, 14, 1.3, hex_rgba("#34302b"))
        c.rect(cx - 1, 14, cx + 1, 21, hex_rgba("#7b7368"))
        c.rect(cx - 5, 22, cx + 5, 24, hex_rgba("#524c45"))
    c.add_ps1_dither(strength=2)
    return c.to_blender_image("Tex_OculusFace")


def build_plaza_wave_texture() -> bpy.types.Image:
    """128×128 pale concrete plaza with organic darker stone sweeping waves (refs 2.42.52 & 3.03.24!)."""
    w, h = 128, 128
    c = PixelCanvas(w, h, hex_rgba("#c8c4bc"))
    yy, xx = np.ogrid[:h, :w]
    wave = np.sin(xx * 0.085 + np.cos(yy * 0.07) * 1.6) + 0.55 * np.cos(yy * 0.11)
    # Dark stone border ribbons framing wavy pale islands
    band_dark = (wave > 0.35) & (wave < 0.62)
    band_mid = (wave >= 0.62) & (wave < 0.85)
    c.buf[band_dark] = hex_rgba("#7e7a72")
    c.buf[band_mid] = hex_rgba("#a8a39a")
    # Crisp expansion joint grid hints
    for g in range(0, w, 16):
        c.rect(g, 0, g + 1, h, hex_rgba("#b4b0a8"))
        c.rect(0, g, w, g + 1, hex_rgba("#b4b0a8"))
    c.add_ps1_dither(strength=2)
    return c.to_blender_image("Tex_PlazaWave")


def build_distrito_sign_texture() -> bpy.types.Image:
    """64×192 sleek black monolith totem with crisp vertical white 'DISTRITO ALAMEDA' + QR badge (ref 3.03.24!)."""
    w, h = 64, 192
    c = PixelCanvas(w, h, hex_rgba("#16181c"))
    c.rect(0, 0, 3, h, hex_rgba("#2b2f36"))
    c.rect(w - 3, 0, w, h, hex_rgba("#2b2f36"))
    # Small white square QR badge near upper-middle
    c.rect(20, 44, 44, 68, hex_rgba("#f0f2f5"))
    for qy in range(47, 65, 4):
        for qx in range(23, 41, 4):
            if (qx + qy) % 8 == 0 or (qx == 23 and qy == 47):
                c.rect(qx, qy, qx + 3, qy + 3, hex_rgba("#16181c"))
    # Small crisp circular logo at very top
    c.circle(32, 22, 8, hex_rgba("#f0f2f5"), r_inner=4)
    c.circle(32, 22, 2.5, hex_rgba("#e62e8a"))
    # Bold vertical white text going upward along left column
    c.draw_text_vertical(14, 180, "DISTRITO", hex_rgba("#f4f6f9"), scale=1)
    c.draw_text_vertical(34, 174, "ALAMEDA", hex_rgba("#f4f6f9"), scale=1)
    return c.to_blender_image("Tex_DistritoAlameda")


def build_concrete_texture() -> bpy.types.Image:
    w, h = 64, 64
    c = PixelCanvas(w, h, hex_rgba("#d8d2c8"))
    for y in range(0, h, 16):
        c.rect(0, y, w, y + 1, hex_rgba("#bfb9ae"))
    for x in range(0, w, 32):
        c.rect(x, 0, x + 1, h, hex_rgba("#c6c0b5"))
    c.add_ps1_dither(strength=3)
    return c.to_blender_image("Tex_Concrete")


# ---------------------------------------------------------------------------
# Material & geometry helpers
# ---------------------------------------------------------------------------

def make_mat(
    name: str,
    base_color: tuple[float, float, float, float] = (1, 1, 1, 1),
    roughness: float = 0.78,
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


def assign_mat(obj: bpy.types.Object, mat: bpy.types.Material):
    if obj.data.materials:
        obj.data.materials[0] = mat
    else:
        obj.data.materials.append(mat)


def add_cylinder_uv(
    name: str,
    r_bottom: float,
    r_top: float,
    z0: float,
    z1: float,
    segs: int,
    mat_side: bpy.types.Material,
    mat_cap: bpy.types.Material,
    u_offset: float = 0.0,
    cap_top: bool = True,
    cap_bot: bool = False,
    loc: tuple[float, float] = (0.0, 0.0),
    collector: list[bpy.types.Object] | None = None,
) -> bpy.types.Object:
    bm = bmesh.new()
    bot_v, top_v = [], []
    for i in range(segs):
        ang = (i / segs) * 2.0 * math.pi
        ca, sa = math.cos(ang), math.sin(ang)
        bot_v.append(bm.verts.new((loc[0] + ca * r_bottom, loc[1] + sa * r_bottom, z0)))
        top_v.append(bm.verts.new((loc[0] + ca * r_top, loc[1] + sa * r_top, z1)))

    # Keep duplicate seam column via per-loop UVs wrapping cleanly [0..1]
    side_faces = []
    for i in range(segs):
        i1 = (i + 1) % segs
        f = bm.faces.new((bot_v[i], bot_v[i1], top_v[i1], top_v[i]))
        f.material_index = 0
        side_faces.append((f, i))
    if cap_top:
        ft = bm.faces.new(top_v)
        ft.material_index = 1
    if cap_bot:
        fb = bm.faces.new(bot_v[::-1])
        fb.material_index = 1

    uv = bm.loops.layers.uv.new("UVMap")
    for f, i in side_faces:
        u0 = (i / segs) + u_offset
        u1 = ((i + 1) / segs) + u_offset
        # Loop order: bot[i], bot[i1], top[i1], top[i]
        uvs = [(u0, 0.0), (u1, 0.0), (u1, 1.0), (u0, 1.0)]
        for lp, uv_c in zip(f.loops, uvs):
            lp[uv].uv = uv_c
    for f in bm.faces:
        if f.material_index == 1:
            for lp in f.loops:
                lp[uv].uv = (lp.vert.co.x / (2.0 * max(r_top, 1.0)) + 0.5, lp.vert.co.y / (2.0 * max(r_top, 1.0)) + 0.5)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name + "_Mesh")
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(mat_side)
    obj.data.materials.append(mat_cap)
    if collector is not None:
        collector.append(obj)
    return obj


def add_box(
    name: str,
    size: tuple[float, float, float],
    loc: tuple[float, float, float],
    mat: bpy.types.Material,
    rot: tuple[float, float, float] = (0, 0, 0),
    collector: list[bpy.types.Object] | None = None,
) -> bpy.types.Object:
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:
        v.co.x *= size[0]
        v.co.y *= size[1]
        v.co.z *= size[2]
    uv = bm.loops.layers.uv.new("UVMap")
    for f in bm.faces:
        n = f.normal
        for lp in f.loops:
            co = lp.vert.co
            if abs(n.x) > 0.5:
                lp[uv].uv = (co.y / max(1e-4, size[1]) + 0.5, co.z / max(1e-4, size[2]) + 0.5)
            elif abs(n.y) > 0.5:
                lp[uv].uv = (co.x / max(1e-4, size[0]) + 0.5, co.z / max(1e-4, size[2]) + 0.5)
            else:
                lp[uv].uv = (co.x / max(1e-4, size[0]) + 0.5, co.y / max(1e-4, size[1]) + 0.5)
    mesh = bpy.data.meshes.new(name + "_Mesh")
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = loc
    obj.rotation_euler = rot
    bpy.context.collection.objects.link(obj)
    assign_mat(obj, mat)
    if collector is not None:
        collector.append(obj)
    return obj


def build_dome_shell(mat_dome: bpy.types.Material, parts: list[bpy.types.Object]):
    """Smooth low-poly hemispherical dome (24 segs × 7 rings) with clean cylindrical mural UV unwrap."""
    bm = bmesh.new()
    segs = 24
    rings = 7
    grid = []
    for ri in range(rings + 1):
        phi = (ri / rings) * (math.pi * 0.44)  # meets oculus lantern cleanly at top
        r = math.cos(phi) * DOME_R
        z = DOME_BASE_Z + math.sin(phi) * DOME_H
        row = []
        for si in range(segs):
            ang = (si / segs) * 2.0 * math.pi
            row.append(bm.verts.new((math.cos(ang) * r, math.sin(ang) * r, z)))
        grid.append(row)

    uv = bm.loops.layers.uv.new("UVMap")
    for ri in range(rings):
        v0 = ri / rings
        v1 = (ri + 1) / rings
        for si in range(segs):
            s1 = (si + 1) % segs
            f = bm.faces.new((grid[ri][si], grid[ri][s1], grid[ri + 1][s1], grid[ri + 1][si]))
            u0 = si / segs
            u1 = (si + 1) / segs
            for lp, uv_c in zip(f.loops, [(u0, v0), (u1, v0), (u1, v1), (u0, v1)]):
                lp[uv].uv = uv_c

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new("DomeShell_Mesh")
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new("DomeShell", mesh)
    bpy.context.collection.objects.link(obj)
    assign_mat(obj, mat_dome)
    parts.append(obj)

    # 4 smooth continuous pale meridian ribs hugging the dome surface snugly (zero spikes!)
    rib_mat = bpy.data.materials["Mat_DomeConcrete"]
    for r_idx in range(4):
        ang = math.radians(34 + r_idx * 90)
        ca, sa = math.cos(ang), math.sin(ang)
        bm_r = bmesh.new()
        r_rings = []
        for ri in range(rings + 1):
            phi = (ri / rings) * (math.pi * 0.44)
            rr = math.cos(phi) * (DOME_R + 0.09)
            zz = DOME_BASE_Z + math.sin(phi) * (DOME_H + 0.07)
            center = Vector((ca * rr, sa * rr, zz))
            tangent_h = Vector((-sa, ca, 0.0))  # horizontal sideways across rib
            normal_out = Vector((ca * math.cos(phi), sa * math.cos(phi), math.sin(phi))).normalized()
            hw, hh = 0.17, 0.11
            r_rings.append([
                bm_r.verts.new(center - tangent_h * hw - normal_out * 0.04),
                bm_r.verts.new(center + tangent_h * hw - normal_out * 0.04),
                bm_r.verts.new(center + tangent_h * hw + normal_out * hh),
                bm_r.verts.new(center - tangent_h * hw + normal_out * hh),
            ])
        for ri in range(rings):
            a0, a1 = r_rings[ri], r_rings[ri + 1]
            for s in range(4):
                s1 = (s + 1) % 4
                bm_r.faces.new((a0[s], a0[s1], a1[s1], a1[s]))
        uv_r = bm_r.loops.layers.uv.new("UVMap")
        for f in bm_r.faces:
            for lp in f.loops:
                lp[uv_r].uv = (0.5, 0.5)
        bmesh.ops.recalc_face_normals(bm_r, faces=bm_r.faces)
        m_rib = bpy.data.meshes.new(f"DomeRib_{r_idx}_Mesh")
        bm_r.to_mesh(m_rib)
        bm_r.free()
        o_rib = bpy.data.objects.new(f"DomeRib_{r_idx}", m_rib)
        bpy.context.collection.objects.link(o_rib)
        assign_mat(o_rib, rib_mat)
        parts.append(o_rib)


def build_front_plaza(mats: dict[str, bpy.types.Material], parts: list[bpy.types.Object]):
    """Wavy front Constituyentes plaza apron, white planters, hedges, bench, sculpture, monolith sign & lamps!"""
    # Wavy concrete apron extending cleanly forward along +Y (glTF -Z) with -2.0 m buried skirt!
    bm = bmesh.new()
    pts_top = [
        (-19.5, 11.0, 0.14),
        (19.5, 11.0, 0.14),
        (19.5, 29.5, 0.14),
        (12.0, 32.0, 0.14),
        (-12.0, 32.0, 0.14),
        (-19.5, 29.5, 0.14),
    ]
    top_v = [bm.verts.new(p) for p in pts_top]
    bot_v = [bm.verts.new((p[0], p[1], SKIRT_DEPTH)) for p in pts_top]
    f_top = bm.faces.new(top_v)
    f_top.material_index = 0
    for i in range(len(pts_top)):
        i1 = (i + 1) % len(pts_top)
        f = bm.faces.new((bot_v[i], bot_v[i1], top_v[i1], top_v[i]))
        f.material_index = 1
    uv = bm.loops.layers.uv.new("UVMap")
    for f in bm.faces:
        for lp in f.loops:
            lp[uv].uv = ((lp.vert.co.x + 20.0) / 40.0, (lp.vert.co.y - 11.0) / 22.0)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    m_plaza = bpy.data.meshes.new("PlazaApron_Mesh")
    bm.to_mesh(m_plaza)
    bm.free()
    o_plaza = bpy.data.objects.new("PlazaApron", m_plaza)
    bpy.context.collection.objects.link(o_plaza)
    o_plaza.data.materials.append(mats["plaza"])
    o_plaza.data.materials.append(mats["concrete"])
    parts.append(o_plaza)

    # White concrete planter beds + lush low green hedges flanking the plaza walkway (ref 3.03.24!)
    for sx in (-1.0, 1.0):
        tag = "R" if sx > 0 else "L"
        add_box(f"Planter_{tag}", (7.6, 2.2, 0.65), (sx * 12.2, 23.8, 0.44), mats["concrete"], rot=(0, 0, sx * 0.14), collector=parts)
        add_box(f"Hedge_{tag}", (6.9, 1.65, 0.72), (sx * 12.2, 23.8, 1.05), mats["hedge"], rot=(0, 0, sx * 0.14), collector=parts)
        # Side planter hugging drum apron
        add_box(f"PlanterBack_{tag}", (5.2, 1.9, 0.62), (sx * 13.6, 17.5, 0.42), mats["concrete"], rot=(0, 0, -sx * 0.35), collector=parts)
        add_box(f"HedgeBack_{tag}", (4.6, 1.4, 0.64), (sx * 13.6, 17.5, 0.96), mats["hedge"], rot=(0, 0, -sx * 0.35), collector=parts)

    # Curved pale concrete bench (front right plaza)
    add_box("Bench_Seat", (4.2, 0.75, 0.48), (11.2, 27.6, 0.38), mats["concrete"], rot=(0, 0, -0.25), collector=parts)

    # Abstract bronze/stone pedestal sculpture on 2-tier circular concrete plinth (ref 3.03.24!)
    sc_x, sc_y = -5.6, 25.0
    add_cylinder_uv("Plinth_Low", 2.6, 2.55, 0.10, 0.36, 14, mats["concrete"], mats["concrete"], loc=(sc_x, sc_y), collector=parts)
    add_cylinder_uv("Plinth_Top", 1.9, 1.85, 0.36, 0.64, 14, mats["concrete"], mats["concrete"], loc=(sc_x, sc_y), collector=parts)
    # Organic sculpted twin-ribbon bronze figure rising ~4.0 m
    bm_sc = bmesh.new()
    rings = [
        (0.0, 0.0, 0.64, 0.85, 0.52, 0.0),
        (-0.18, 0.08, 1.65, 0.72, 0.46, 0.25),
        (0.22, -0.05, 2.75, 0.80, 0.42, -0.20),
        (-0.12, 0.06, 3.85, 0.56, 0.36, 0.35),
        (0.08, 0.0, 4.65, 0.34, 0.26, 0.10),
    ]
    n_s = 8
    rv = []
    for cx, cy, cz, rx, ry, twist in rings:
        row = []
        for s in range(n_s):
            a = (s / n_s) * 2.0 * math.pi + twist
            row.append(bm_sc.verts.new((sc_x + cx + math.cos(a) * rx, sc_y + cy + math.sin(a) * ry, cz)))
        rv.append(row)
    for ri in range(len(rv) - 1):
        for s in range(n_s):
            s1 = (s + 1) % n_s
            bm_sc.faces.new((rv[ri][s], rv[ri][s1], rv[ri + 1][s1], rv[ri + 1][s]))
    bm_sc.faces.new(rv[-1])
    bmesh.ops.recalc_face_normals(bm_sc, faces=bm_sc.faces)
    uv = bm_sc.loops.layers.uv.new("UVMap")
    for f in bm_sc.faces:
        for lp in f.loops:
            lp[uv].uv = (0.5, 0.5)
    m_sc = bpy.data.meshes.new("PlazaSculpture_Mesh")
    bm_sc.to_mesh(m_sc)
    bm_sc.free()
    o_sc = bpy.data.objects.new("PlazaSculpture", m_sc)
    bpy.context.collection.objects.link(o_sc)
    assign_mat(o_sc, mats["bronze"])
    parts.append(o_sc)

    # Sleek black vertical 'DISTRITO ALAMEDA' monolith sign (ref 3.03.24 right foreground!)
    sg_x, sg_y, sg_rot = 6.2, 26.2, 0.28
    add_box("Distrito_Monolith", (1.18, 0.24, 4.60), (sg_x, sg_y, 2.42), mats["dark_steel"], rot=(0.0, 0.0, sg_rot), collector=parts)
    # Front textured panel facing +Y (glTF -Z)
    bm_p = bmesh.new()
    hw, hh = 0.57, 2.24
    v0 = bm_p.verts.new((-hw, 0.13, -hh))
    v1 = bm_p.verts.new((hw, 0.13, -hh))
    v2 = bm_p.verts.new((hw, 0.13, hh))
    v3 = bm_p.verts.new((-hw, 0.13, hh))
    f = bm_p.faces.new((v1, v0, v3, v2))  # front normal points +Y
    uv = bm_p.loops.layers.uv.new("UVMap")
    for lp, uv_c in zip(f.loops, [(0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0)]):
        lp[uv].uv = uv_c
    m_p = bpy.data.meshes.new("Distrito_SignFace_Mesh")
    bm_p.to_mesh(m_p)
    bm_p.free()
    o_p = bpy.data.objects.new("Distrito_SignFace", m_p)
    o_p.location = (sg_x, sg_y, 2.42)
    o_p.rotation_euler = (0.0, 0.0, sg_rot)
    bpy.context.collection.objects.link(o_p)
    assign_mat(o_p, mats["sign"])
    parts.append(o_p)

    # Slim grey cylindrical bollard lamps with warm glowing diffusers (Mat_DomeLampGlow!)
    lamp_coords = [
        (-9.2, 26.8), (-2.6, 28.4), (3.4, 28.4), (9.4, 25.8),
        (-13.8, 20.6), (13.8, 20.6),
    ]
    for li, (lx, ly) in enumerate(lamp_coords):
        add_cylinder_uv(f"LampPole_{li}", 0.16, 0.14, 0.10, 3.35, 8, mats["dark_steel"], mats["dark_steel"], loc=(lx, ly), collector=parts)
        add_cylinder_uv(f"LampHead_{li}", 0.17, 0.17, 3.35, 4.05, 8, mats["lamp_glow"], mats["lamp_glow"], loc=(lx, ly), collector=parts)


def join_into_single(parts: list[bpy.types.Object], name: str) -> bpy.types.Object:
    bpy.ops.object.select_all(action="DESELECT")
    for o in parts:
        o.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.join()
    obj = parts[0]
    obj.name = name
    obj.data.name = name + "_Mesh"
    bpy.ops.object.select_all(action="DESELECT")
    return obj


# ---------------------------------------------------------------------------
# Dusk preview rendering (matching ESTETICA.md)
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
    ramp.color_ramp.elements[0].color = (0.38, 0.16, 0.24, 1.0)
    ramp.color_ramp.elements[1].position = 0.62
    ramp.color_ramp.elements[1].color = (0.07, 0.06, 0.17, 1.0)
    tc = nt.nodes.new("ShaderNodeTexCoord")
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    out_w = nt.nodes.new("ShaderNodeOutputWorld")
    nt.links.new(tc.outputs["Generated"], sep.inputs["Vector"])
    nt.links.new(sep.outputs["Z"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], bg.inputs["Color"])
    nt.links.new(bg.outputs["Background"], out_w.inputs["Surface"])

    g_mesh = bpy.data.meshes.new("PreviewGround_Mesh")
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=140.0)
    bm.to_mesh(g_mesh)
    bm.free()
    ground = bpy.data.objects.new("PreviewGround", g_mesh)
    ground.location = (0, 0, -0.02)
    bpy.context.collection.objects.link(ground)
    assign_mat(ground, make_mat("PreviewGroundMat", base_color=(0.12, 0.11, 0.15, 1.0), roughness=0.95))

    def add_sun(name, color, energy, rot_deg):
        ld = bpy.data.lights.new(name, type="SUN")
        ld.color = color
        ld.energy = energy
        lo = bpy.data.objects.new(name, ld)
        lo.rotation_euler = tuple(math.radians(a) for a in rot_deg)
        bpy.context.collection.objects.link(lo)
        return lo

    lights = [
        add_sun("Key_Sunset", (1.0, 0.72, 0.48), 2.5, (58, 0, -42)),
        add_sun("Rim_Violet", (0.56, 0.50, 1.0), 1.35, (48, 0, 140)),
        add_sun("Fill_Soft", (0.88, 0.84, 1.0), 0.80, (70, 0, 35)),
    ]

    cam_data = bpy.data.cameras.new("PreviewCam")
    cam_data.lens = 30.0
    cam = bpy.data.objects.new("PreviewCam", cam_data)
    bpy.context.collection.objects.link(cam)
    scene.camera = cam

    def aim(pos, target):
        cam.location = Vector(pos)
        cam.rotation_euler = (Vector(target) - cam.location).to_track_quat("-Z", "Y").to_euler()

    shots = [
        # Front-3/4 showing teal-coral dome mural + portrait drum + wavy plaza!
        ("dome_front34.png", (36.0, 42.0, 18.0), (0.0, 8.0, 10.5)),
        # Eye-level Constituyentes view matching Screenshot 3.03.24 (full sign, sculpture & dome)!
        ("dome_constituyentes.png", (1.5, 56.0, 4.8), (0.0, 12.0, 10.6)),
        # High aerial showing full dual dome mural + roof HVAC + plaza + lantern!
        ("dome_aerial.png", (42.0, -34.0, 44.0), (0.0, 4.0, 10.0)),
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


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)

    img_drum = build_drum_murals_texture()
    img_dome = build_dome_mural_texture()
    img_oculus = build_oculus_face_texture()
    img_plaza = build_plaza_wave_texture()
    img_sign = build_distrito_sign_texture()
    img_conc = build_concrete_texture()

    mats = {
        "drum": make_mat("Mat_DomeDrumMurals", roughness=0.78, image=img_drum),
        "dome": make_mat("Mat_DomeMural", roughness=0.72, image=img_dome),
        "oculus": make_mat("Mat_DomeOculus", roughness=0.76, image=img_oculus),
        "plaza": make_mat("Mat_DomePlaza", roughness=0.86, image=img_plaza),
        "sign": make_mat(
            "Mat_DomeSign",
            roughness=0.45,
            image=img_sign,
            emissive_strength=0.45,
            emissive_from_image=True,
        ),
        "concrete": make_mat("Mat_DomeConcrete", roughness=0.85, image=img_conc),
        "dark_steel": make_mat("Mat_DomeDarkSteel", base_color=(0.11, 0.12, 0.14, 1.0), roughness=0.55, metallic=0.35),
        "hvac": make_mat("Mat_DomeHVAC", base_color=(0.86, 0.85, 0.83, 1.0), roughness=0.72),
        "hedge": make_mat("Mat_DomeHedge", base_color=(0.20, 0.36, 0.14, 1.0), roughness=0.92),
        "bronze": make_mat("Mat_DomeSculpture", base_color=(0.56, 0.46, 0.38, 1.0), roughness=0.50, metallic=0.40),
        "lamp_glow": make_mat(
            "Mat_DomeLampGlow",
            base_color=(1.0, 0.94, 0.78, 1.0),
            roughness=0.20,
            emissive=(1.0, 0.86, 0.56),
            emissive_strength=3.2,
        ),
        "win_glow": make_mat(
            "Mat_DomeWindowGlow",
            base_color=(0.95, 0.82, 0.55, 1.0),
            roughness=0.22,
            emissive=(1.0, 0.76, 0.38),
            emissive_strength=1.5,
        ),
    }

    parts: list[bpy.types.Object] = []

    # 1. Buried concrete skirt + main cylindrical portrait-mural drum
    add_cylinder_uv("Drum_Skirt", DRUM_R + 0.15, DRUM_R + 0.15, SKIRT_DEPTH, 0.25, 24, mats["concrete"], mats["concrete"], collector=parts)
    add_cylinder_uv("Drum_Main", DRUM_R, DRUM_R, 0.0, DRUM_H, 24, mats["drum"], mats["concrete"], collector=parts)

    # 2. Crisp white overhanging coping ring + upper dark steel perimeter rail (ref 2.42.52!)
    add_cylinder_uv("Drum_Coping", DRUM_R + 0.55, DRUM_R + 0.55, DRUM_H, DRUM_H + 0.65, 24, mats["concrete"], mats["concrete"], collector=parts)
    add_cylinder_uv("Drum_RailRing", DRUM_R + 0.25, DRUM_R + 0.25, DRUM_H + 1.48, DRUM_H + 1.62, 24, mats["dark_steel"], mats["dark_steel"], cap_top=False, collector=parts)
    for pi in range(16):
        ang = (pi / 16) * 2.0 * math.pi
        add_box(
            f"RailPost_{pi}",
            (0.14, 0.14, 0.90),
            (math.cos(ang) * (DRUM_R + 0.25), math.sin(ang) * (DRUM_R + 0.25), DRUM_H + 1.10),
            mats["dark_steel"],
            collector=parts,
        )

    # 3. Recessed upper drum with ROUND porthole windows + white rooftop HVAC boxes (ref 2.42.52!)
    add_cylinder_uv("UpperDrum", UPPER_DRUM_R, UPPER_DRUM_R, DRUM_H + 0.6, UPPER_DRUM_H, 24, mats["concrete"], mats["concrete"], collector=parts)
    for wi in range(12):
        ang = (wi / 12) * 2.0 * math.pi + 0.12
        ca, sa = math.cos(ang), math.sin(ang)
        wx, wy, wz = ca * (UPPER_DRUM_R + 0.05), sa * (UPPER_DRUM_R + 0.05), DRUM_H + 2.15
        # Round octagonal concrete porthole bezel + glowing circular pane
        def make_disc(name, radius, depth, mat, offset_r=0.0):
            bm_p = bmesh.new()
            segs_p = 10
            fv, bv = [], []
            tx, ty = -sa, ca
            for s in range(segs_p):
                a = (s / segs_p) * 2.0 * math.pi
                px = math.cos(a) * radius
                pz = math.sin(a) * radius
                c_base = Vector((wx + ca * offset_r, wy + sa * offset_r, wz))
                fv.append(bm_p.verts.new(c_base + Vector((tx * px, ty * px, pz)) + Vector((ca * depth, sa * depth, 0))))
                bv.append(bm_p.verts.new(c_base + Vector((tx * px, ty * px, pz))))
            bm_p.faces.new(fv)
            for s in range(segs_p):
                s1 = (s + 1) % segs_p
                bm_p.faces.new((bv[s], bv[s1], fv[s1], fv[s]))
            uv_p = bm_p.loops.layers.uv.new("UVMap")
            for f in bm_p.faces:
                for lp in f.loops:
                    lp[uv_p].uv = (0.5, 0.5)
            bmesh.ops.recalc_face_normals(bm_p, faces=bm_p.faces)
            mp = bpy.data.meshes.new(name + "_Mesh")
            bm_p.to_mesh(mp)
            bm_p.free()
            op = bpy.data.objects.new(name, mp)
            bpy.context.collection.objects.link(op)
            assign_mat(op, mat)
            parts.append(op)
        make_disc(f"PortholeFrame_{wi}", 1.02, 0.24, mats["hvac"], 0.0)
        make_disc(f"PortholeGlow_{wi}", 0.72, 0.29, mats["win_glow"], 0.02)

    # White HVAC boxes tucked on circular ledge terrace
    for hi, ang_deg in enumerate([25, 78, 145, 205, 265, 322]):
        ang = math.radians(ang_deg)
        hx, hy = math.cos(ang) * 15.8, math.sin(ang) * 15.8
        add_box(f"HVAC_{hi}", (1.9, 2.8, 1.35), (hx, hy, DRUM_H + 1.32), mats["hvac"], rot=(0, 0, ang), collector=parts)

    # 4. Iconic broad hemispherical dual-mural dome + meridian ribs
    build_dome_shell(mats["dome"], parts)

    # 5. Sculpted carved-face cylindrical oculus lantern + cap + tiny spire (ref 3.03.24!)
    add_cylinder_uv("Oculus_Lantern", LANTERN_R, LANTERN_R, 24.0, LANTERN_TOP_Z, 12, mats["oculus"], mats["concrete"], collector=parts)
    add_cylinder_uv("Oculus_Cap", LANTERN_R + 0.25, LANTERN_R + 0.15, LANTERN_TOP_Z, LANTERN_TOP_Z + 0.38, 12, mats["concrete"], mats["concrete"], collector=parts)
    add_cylinder_uv("Oculus_Spire", 0.06, 0.03, LANTERN_TOP_Z + 0.38, LANTERN_TOP_Z + 2.35, 6, mats["dark_steel"], mats["dark_steel"], collector=parts)

    # 6. Front Constituyentes wavy plaza, planters, bench, sculpture, DISTRITO ALAMEDA sign & bollard lamps
    build_front_plaza(mats, parts)

    # Join all static pieces into one crisp multi-material mesh node for minimal draw calls & compact .glb!
    merged = join_into_single(parts, "PenduloDome")
    bpy.context.view_layer.update()

    merged.data.calc_loop_triangles()
    verts = len(merged.data.vertices)
    tris = len(merged.data.loop_triangles)
    bb_min = Vector((1e9, 1e9, 1e9))
    bb_max = Vector((-1e9, -1e9, -1e9))
    for corner in merged.bound_box:
        wc = merged.matrix_world @ Vector(corner)
        bb_min.x, bb_min.y, bb_min.z = min(bb_min.x, wc.x), min(bb_min.y, wc.y), min(bb_min.z, wc.z)
        bb_max.x, bb_max.y, bb_max.z = max(bb_max.x, wc.x), max(bb_max.y, wc.y), max(bb_max.z, wc.z)
    mat_names = sorted({m.name for m in merged.data.materials if m})

    print("=== Péndulo de Foucault Dome Stats (Blender Z-up, +Y forward) ===")
    print(f"Verts: {verts}, Tris: {tris}")
    print(f"Blender BBox min: ({bb_min.x:.2f}, {bb_min.y:.2f}, {bb_min.z:.2f}) max: ({bb_max.x:.2f}, {bb_max.y:.2f}, {bb_max.z:.2f})")
    print(
        f"glTF    BBox min: ({bb_min.x:.2f}, {bb_min.z:.2f}, {-bb_max.y:.2f}) "
        f"max: ({bb_max.x:.2f}, {bb_max.z:.2f}, {-bb_min.y:.2f})"
    )
    print(f"Dimensions (W x H x L): {bb_max.x - bb_min.x:.2f} x {bb_max.z - bb_min.z:.2f} x {bb_max.y - bb_min.y:.2f} m")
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
    print(f"Exported: {OUT_GLB} ({OUT_GLB.stat().st_size / 1024.0:.1f} KB)")

    if RENDER_PREVIEWS:
        for p in render_previews(PREVIEW_DIR):
            print(f"Preview: {p}")


if __name__ == "__main__":
    main()
