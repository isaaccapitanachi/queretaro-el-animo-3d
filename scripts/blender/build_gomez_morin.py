#!/usr/bin/env python3
"""
Etapa 7 — Blender 4.5 LTS headless builder for:
  Centro Educativo y Cultural del Estado de Querétaro «Manuel Gómez Morín» (CECEQ)

Outputs:
  - public/models/gomez_morin.glb  (PS1 soft-nostalgia style, < 300 KB)

Coordinate convention (Blender Z-up, Y-forward -> glTF Y-up, -Z forward):
  - Front plaza / Constituyentes entrance: Blender +Y -> glTF -Z
  - Up: Blender +Z -> glTF +Y
  - Ground level: Z = 0.0 (with -2.0 m concrete foundation skirt down to Z = -2.0)

Usage:
  /Applications/Blender.app/Contents/MacOS/Blender --background --python scripts/blender/build_gomez_morin.py
"""

from __future__ import annotations

import math
import os
import struct
import tempfile
import zlib
from pathlib import Path

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector

ROOT = Path(__file__).resolve().parents[2]
OUT_GLB = ROOT / "public" / "models" / "gomez_morin.glb"
PREVIEW_DIR = Path(
    os.environ.get(
        "Q3D_PREVIEW_DIR",
        "/Users/user/.gemini/antigravity/brain/380f1f85-721e-4351-9d53-0e9486c1fec9",
    )
)


# ---------------------------------------------------------------------------
# Pure-Python PNG writer + crisp PS1 pixel texture generators (no PIL needed)
# ---------------------------------------------------------------------------

def write_png_rgba(path: Path, arr: np.ndarray) -> None:
    """Write uint8 RGBA numpy array (H, W, 4), top-row first, to PNG."""
    h, w, _ = arr.shape
    raw = b"".join(b"\x00" + arr[y].tobytes() for y in range(h))

    def chunk(tag: bytes, data: bytes) -> bytes:
        crc = zlib.crc32(tag + data) & 0xFFFFFFFF
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", crc)

    ihdr = struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0)
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b"")
    path.write_bytes(png)


# Compact 5x7 uppercase pixel font for crisp PS1 signage
FONT_5X7 = {
    "A": ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
    "B": ["11110", "10001", "10001", "11110", "10001", "10001", "11110"],
    "C": ["01111", "10000", "10000", "10000", "10000", "10000", "01111"],
    "D": ["11110", "10001", "10001", "10001", "10001", "10001", "11110"],
    "E": ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
    "F": ["11111", "10000", "10000", "11110", "10000", "10000", "10000"],
    "G": ["01111", "10000", "10000", "10111", "10001", "10001", "01110"],
    "H": ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
    "I": ["11111", "00100", "00100", "00100", "00100", "00100", "11111"],
    "J": ["00111", "00010", "00010", "00010", "10010", "10010", "01100"],
    "L": ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
    "M": ["10001", "11011", "10101", "10101", "10001", "10001", "10001"],
    "N": ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
    "O": ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
    "P": ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
    "Q": ["01110", "10001", "10001", "10001", "10101", "10010", "01101"],
    "R": ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
    "S": ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
    "T": ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
    "U": ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
    "V": ["10001", "10001", "10001", "10001", "10001", "01010", "00100"],
    "Y": ["10001", "10001", "01010", "00100", "00100", "00100", "00100"],
    "Z": ["11111", "00001", "00010", "00100", "01000", "10000", "11111"],
    " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
    ".": ["00000", "00000", "00000", "00000", "00000", "01100", "01100"],
    "-": ["00000", "00000", "00000", "11111", "00000", "00000", "00000"],
}


def draw_text(img: np.ndarray, text: str, x0: int, y0: int, scale: int, color: tuple[int, int, int, int]) -> None:
    x = x0
    h, w, _ = img.shape
    for ch in text.upper():
        glyph = FONT_5X7.get(ch, FONT_5X7[" "])
        for ry, row in enumerate(glyph):
            for rx, bit in enumerate(row):
                if bit == "1":
                    ys = y0 + ry * scale
                    xs = x + rx * scale
                    ye = min(h, ys + scale)
                    xe = min(w, xs + scale)
                    if ys >= 0 and xs >= 0 and ys < h and xs < w:
                        img[ys:ye, xs:xe] = color
        x += 6 * scale


def build_textures(tex_dir: Path) -> dict[str, Path]:
    rng = np.random.default_rng(7712)
    paths: dict[str, Path] = {}

    # 1. Curtain wall diffuse + emissive (256x128: dark steel grid + tinted dusk glass + warm amber interior bays)
    w, h = 256, 128
    cw = np.zeros((h, w, 4), dtype=np.uint8)
    cw_em = np.zeros((h, w, 4), dtype=np.uint8)
    cw_em[:, :, 3] = 255
    # Base glass gradient (sky reflection top -> warm interior base)
    for y in range(h):
        t = y / (h - 1)
        r = int(52 + 28 * (1 - t))
        g = int(68 + 30 * (1 - t))
        b = int(96 + 38 * (1 - t))
        cw[y, :, :] = (r, g, b, 255)

    # 16 cols x 4 floor rows
    cols, rows = 16, 4
    cell_w, cell_h = w // cols, h // rows
    for ry in range(rows):
        for cx in range(cols):
            x0, x1 = cx * cell_w + 2, (cx + 1) * cell_w - 2
            y0, y1 = ry * cell_h + 2, (ry + 1) * cell_h - 2
            # Subtle per-pane glass reflection variance
            dv = int(rng.integers(-10, 14))
            pane = np.clip(cw[y0:y1, x0:x1, :3].astype(np.int16) + dv, 22, 180).astype(np.uint8)
            cw[y0:y1, x0:x1, :3] = pane
            # Warm illuminated library/gallery bays (grouped realistically across floors)
            lit = (cx * 7 + ry * 11) % 5 in (0, 2) or (ry == 3 and cx % 3 != 1)
            if lit:
                warm = (242, 182, 92) if (cx + ry) % 2 == 0 else (255, 208, 126)
                cw[y0 + 1 : y1 - 1, x0 + 1 : x1 - 1, :3] = (
                    int(warm[0] * 0.72),
                    int(warm[1] * 0.72),
                    int(warm[2] * 0.72),
                )
                cw_em[y0 + 1 : y1 - 1, x0 + 1 : x1 - 1, :3] = warm
                # Tiny bookshelf/column silhouettes inside lit gallery windows
                cw_em[y0 + 2 : y1 - 1, x0 + 4 : x0 + 6, :3] = (140, 88, 38)
            # Subtle diagonal specular highlight streak on dark panes
            if not lit and (cx + ry) % 3 == 0:
                for k in range(min(x1 - x0, y1 - y0) - 4):
                    cw[y0 + 1 + k, x0 + 1 + k, :3] = np.clip(
                        cw[y0 + 1 + k, x0 + 1 + k, :3].astype(np.int16) + 28, 0, 255
                    )

    # Thick dark steel mullions + horizontal floor spandrel bands
    steel = (38, 42, 48, 255)
    spandrel = (56, 60, 66, 255)
    for ry in range(rows + 1):
        yy = min(h - 1, ry * cell_h)
        cw[max(0, yy - 2) : min(h, yy + 2), :] = steel
        if ry < rows:
            cw[yy : min(h, yy + 5), :] = spandrel
            cw_em[yy : min(h, yy + 5), :, :3] = 0
    for cx in range(cols + 1):
        xx = min(w - 1, cx * cell_w)
        cw[:, max(0, xx - 1) : min(w, xx + 2)] = steel
        cw_em[:, max(0, xx - 1) : min(w, xx + 2), :3] = 0
    # Heavier structural piers every 4 bays
    for cx in range(0, cols + 1, 4):
        xx = min(w - 1, cx * cell_w)
        cw[:, max(0, xx - 3) : min(w, xx + 3)] = (44, 48, 54, 255)
        cw_em[:, max(0, xx - 3) : min(w, xx + 3), :3] = 0

    p = tex_dir / "tex_curtain_wall.png"
    write_png_rgba(p, cw)
    paths["curtain"] = p
    p_em = tex_dir / "tex_curtain_glow.png"
    write_png_rgba(p_em, cw_em)
    paths["curtain_em"] = p_em

    # 2. Central Péndulo de Foucault dome mural (256x128: brushed silver dome + teal lagoon + PS1 portrait + clouds!)
    dw, dh = 256, 128
    dm = np.zeros((dh, dw, 4), dtype=np.uint8)
    dm[:, :, :3] = (196, 194, 188)  # warm brushed pale concrete-silver dome
    dm[:, :, 3] = 255
    for y in range(dh):
        t = y / dh
        sh = int(12 * (1.0 - abs(t - 0.12) * 2.5))
        dm[y, :, :3] = (
            np.clip(192 + sh, 0, 255),
            np.clip(190 + sh, 0, 255),
            np.clip(186 + sh, 0, 255),
        )
    # Two wide arched mural panels centered on front (+Y -> u=0.25 -> x=64) & rear (-Y -> u=0.75 -> x=192)
    for cx_m in (64, 192):
        for y in range(28, 124):
            t = (y - 28) / 96.0
            for x in range(cx_m - 48, cx_m + 48):
                u = (x - cx_m) / 48.0
                if x < 0 or x >= dw:
                    continue
                if abs(u) > 0.88:
                    dm[y, x, :3] = (158, 118, 96) if abs(u) < 0.94 else (74, 102, 116)
                    continue
                if t < 0.56:
                    cloud = math.sin(u * 5.2 + t * 4.5) * 0.5 + math.cos(u * 3.1 - t * 6.0) * 0.5
                    dm[y, x, :3] = (198, 212, 214) if cloud > 0.25 else (118, 162, 166)
                m_h = 0.44 + 0.12 * math.sin(u * 3.8 + 0.5) - 0.08 * math.cos(u * 6.5)
                if m_h < t < 0.72:
                    dm[y, x, :3] = (28, 52, 62) if t < 0.60 else (38, 74, 82)
                if t >= 0.72:
                    rip = math.sin(y * 0.8 + u * 9.0)
                    dm[y, x, :3] = (34, 108, 122) if rip > 0.2 else (20, 72, 86)
                # Stylized PS1 portrait centered in panel
                dx_h = (u - 0.02) / 0.15
                dy_h = (t - 0.43) / 0.15
                dx_hair = (u + 0.04) / 0.23
                dy_hair = (t - 0.49) / 0.25
                if dx_hair * dx_hair + dy_hair * dy_hair < 1.0 and t > 0.23:
                    dm[y, x, :3] = (26, 26, 32)
                if dx_h * dx_h + dy_h * dy_h < 0.86 and u > -0.09:
                    dm[y, x, :3] = (214, 178, 152)
                    if 0.37 < t < 0.42 and (-0.01 < u < 0.04 or 0.06 < u < 0.11):
                        dm[y, x, :3] = (38, 30, 28)
                dx_b = (u + 0.02) / 0.27
                dy_b = (t - 0.75) / 0.22
                if dx_b * dx_b + dy_b * dy_b < 1.0 and t > 0.57:
                    dm[y, x, :3] = (26, 128, 134) if t > 0.64 else (204, 168, 142)
                    if t > 0.70 and math.sin(u * 26.0) > 0.35:
                        dm[y, x, :3] = (16, 94, 102)
                if math.hypot((u + 0.20) / 0.07, (t - 0.50) / 0.09) < 1.0:
                    dm[y, x, :3] = (46, 166, 152)
    for y in (0, 26, 125):
        dm[y : y + 2, :, :3] = (122, 120, 116)
    for x in range(0, dw, 32):
        dm[:, x : x + 1, :3] = (dm[:, x : x + 1, :3].astype(np.int16) * 78 // 100).astype(np.uint8)
    noise = rng.integers(-6, 7, size=(dh, dw, 1))
    dm[:, :, :3] = np.clip(dm[:, :, :3].astype(np.int16) + noise, 0, 255).astype(np.uint8)
    p = tex_dir / "tex_dome_mural.png"
    write_png_rgba(p, dm)
    paths["dome"] = p

    # 2b. Sculpted stone face / eye-relief texture for top oculus cylinder (64x64, gm_05.png!)
    oc = np.full((64, 64, 4), (118, 108, 100, 255), dtype=np.uint8)
    for fx in (16, 48):
        # Stylized carved eye & brow relief wrapping the oculus drum
        for y in range(14, 52):
            for x in range(fx - 12, fx + 12):
                if not (0 <= x < 64):
                    continue
                u = (x - fx) / 11.0
                v = (y - 32) / 16.0
                if abs(v + 0.55) < 0.14 and abs(u) < 0.9:
                    oc[y, x, :3] = (72, 64, 58)
                if u * u + v * v < 0.42:
                    oc[y, x, :3] = (146, 134, 122)
                if u * u + v * v < 0.16:
                    oc[y, x, :3] = (48, 42, 38)
                if abs(u * u + v * v - 0.50) < 0.10:
                    oc[y, x, :3] = (68, 60, 54)
    noise = rng.integers(-8, 9, size=(64, 64, 1))
    oc[:, :, :3] = np.clip(oc[:, :, :3].astype(np.int16) + noise, 0, 255).astype(np.uint8)
    p_oc = tex_dir / "tex_oculus_stone.png"
    write_png_rgba(p_oc, oc)
    paths["oculus"] = p_oc

    # 2c. Lower circular drum colorful mural panels (256x64, gm_04.png!)
    dr = np.full((64, 256, 4), (218, 214, 206, 255), dtype=np.uint8)
    palette = [
        (164, 108, 86),
        (54, 118, 128),
        (192, 148, 86),
        (78, 98, 122),
        (134, 92, 98),
        (68, 136, 122),
    ]
    for i in range(8):
        x0, x1 = i * 32 + 3, (i + 1) * 32 - 3
        c_bg = palette[i % len(palette)]
        dr[8:56, x0:x1, :3] = c_bg
        # Stylized portrait silhouette inside each framed panel
        cx = (x0 + x1) // 2
        for y in range(12, 54):
            for x in range(x0 + 2, x1 - 2):
                if math.hypot((x - cx) / 6.0, (y - 26) / 8.0) < 1.0:
                    dr[y, x, :3] = (212, 176, 146)
                elif math.hypot((x - cx) / 9.5, (y - 46) / 11.0) < 1.0 and y > 34:
                    dr[y, x, :3] = (42, 64, 78) if i % 2 == 0 else (126, 62, 52)
    noise = rng.integers(-7, 8, size=(64, 256, 1))
    dr[:, :, :3] = np.clip(dr[:, :, :3].astype(np.int16) + noise, 0, 255).astype(np.uint8)
    p_dr = tex_dir / "tex_drum_murals.png"
    write_png_rgba(p_dr, dr)
    paths["drum_murals"] = p_dr

    # 3. Architectural concrete texture with formwork seams & base grime (128x128)
    s = 128
    conc = np.full((s, s, 4), (198, 192, 182, 255), dtype=np.uint8)
    noise = rng.integers(-12, 12, size=(s, s, 1))
    conc[:, :, :3] = np.clip(conc[:, :, :3].astype(np.int16) + noise, 100, 238).astype(np.uint8)
    for y in range(0, s, 32):
        conc[y : y + 2, :, :3] = (146, 140, 132)
    for x in range(0, s, 32):
        conc[:, x : x + 1, :3] = (162, 156, 148)
    # Subtle vertical water-streak patina & bottom wear
    for y in range(s):
        if y > 96:
            d = int(((y - 96) / 32.0) * 34)
            conc[y, :, :3] = np.clip(conc[y, :, :3].astype(np.int16) - d, 75, 255).astype(np.uint8)
    p = tex_dir / "tex_concrete.png"
    write_png_rgba(p, conc)
    paths["concrete"] = p

    # 4. Plaza esplanade paving with diagonal dark-gray graphic bands (128x128, ref 1.47.02!)
    pl = np.full((s, s, 4), (186, 181, 174, 255), dtype=np.uint8)
    for y in range(s):
        for x in range(s):
            if ((x + y) % 64) < 16:
                pl[y, x, :3] = (128, 126, 124)
            if x % 16 == 0 or y % 16 == 0:
                pl[y, x, :3] = (104, 102, 100)
    noise = rng.integers(-9, 10, size=(s, s, 1))
    pl[:, :, :3] = np.clip(pl[:, :, :3].astype(np.int16) + noise, 65, 232).astype(np.uint8)
    p = tex_dir / "tex_plaza.png"
    write_png_rgba(p, pl)
    paths["plaza"] = p

    # 5. Fluted pink-terracotta cantera stone for the front statue column (64x128, ref 1.47.02!)
    cw_c, ch_c = 64, 128
    cc = np.zeros((ch_c, cw_c, 4), dtype=np.uint8)
    cc[:, :, 3] = 255
    for x in range(cw_c):
        flute = math.sin(x * math.pi * 2 / 8.0)
        r = int(176 + 22 * flute)
        g = int(108 + 16 * flute)
        b = int(92 + 14 * flute)
        cc[:, x, :3] = (r, g, b)
    for y in range(0, ch_c, 16):
        cc[y : y + 1, :, :3] = (118, 70, 58)
    noise = rng.integers(-10, 11, size=(ch_c, cw_c, 1))
    cc[:, :, :3] = np.clip(cc[:, :, :3].astype(np.int16) + noise, 45, 240).astype(np.uint8)
    p = tex_dir / "tex_cantera_col.png"
    write_png_rgba(p, cc)
    paths["cantera_col"] = p

    # 6. Bold signage banner: "CENTRO CULTURAL / MANUEL GOMEZ MORIN" (256x64)
    sw, sh = 256, 64
    sg = np.full((sh, sw, 4), (30, 34, 42, 255), dtype=np.uint8)
    # Warm gold & terracotta accent bars
    sg[0:4, :] = (212, 162, 68, 255)
    sg[sh - 4 : sh, :] = (168, 78, 56, 255)
    sg[:, 0:4] = (212, 162, 68, 255)
    sg[:, sw - 4 : sw] = (212, 162, 68, 255)
    draw_text(sg, "CENTRO CULTURAL", 38, 12, 2, (238, 214, 168, 255))
    draw_text(sg, "MANUEL GOMEZ MORIN", 20, 36, 2, (255, 252, 244, 255))
    p = tex_dir / "tex_gm_sign.png"
    write_png_rgba(p, sg)
    paths["sign"] = p

    # 7. Plaza mural wall (warm ochre/cream/teal stylized cultural mural from ref 1.47.02!)
    mw, mh = 256, 64
    mu = np.full((mh, mw, 4), (214, 200, 168, 255), dtype=np.uint8)
    for x in range(mw):
        for y in range(mh):
            wave = math.sin(x * 0.045) * 10 + 34
            if y > wave:
                mu[y, x, :3] = (182, 114, 86) if (x // 48) % 2 == 0 else (98, 128, 148)
            elif (x % 64) > 22 and (x % 64) < 42 and 12 < y < 48:
                dist = math.hypot((x % 64) - 32, y - 30)
                if dist < 13:
                    mu[y, x, :3] = (204, 152, 120) if (x // 64) % 2 == 0 else (228, 188, 134)
                elif dist < 16:
                    mu[y, x, :3] = (96, 64, 54)
    mu[mh - 5 : mh, :, :3] = (112, 98, 88)
    p = tex_dir / "tex_mural.png"
    write_png_rgba(p, mu)
    paths["mural"] = p

    return paths


# ---------------------------------------------------------------------------
# Blender material helpers (PS1 Closest/Nearest filtering + glTF friendly)
# ---------------------------------------------------------------------------

def load_image_nearest(path: Path) -> bpy.types.Image:
    img = bpy.data.images.load(str(path), check_existing=True)
    img.pack()
    return img


def make_textured_mat(
    name: str,
    diff_path: Path,
    roughness: float = 0.82,
    metallic: float = 0.05,
    emissive_path: Path | None = None,
    emissive_strength: float = 0.0,
) -> bpy.types.Material:
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = load_image_nearest(diff_path)
    tex.interpolation = "Closest"  # PS1 crisp texels
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])

    if emissive_path is not None and emissive_strength > 0:
        etex = nt.nodes.new("ShaderNodeTexImage")
        etex.image = load_image_nearest(emissive_path)
        etex.interpolation = "Closest"
        nt.links.new(etex.outputs["Color"], bsdf.inputs["Emission Color"])
        bsdf.inputs["Emission Strength"].default_value = emissive_strength

    return mat


def make_solid_mat(
    name: str,
    rgba: tuple[float, float, float, float],
    roughness: float = 0.78,
    metallic: float = 0.05,
    emission: tuple[float, float, float, float] | None = None,
    emission_strength: float = 0.0,
) -> bpy.types.Material:
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = rgba
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if emission is not None and emission_strength > 0:
        bsdf.inputs["Emission Color"].default_value = emission
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


# ---------------------------------------------------------------------------
# Mesh helpers (clean UVs, low-poly crisp normals)
# ---------------------------------------------------------------------------

def link_obj(name: str, bm: bmesh.types.BMesh, mat: bpy.types.Material, smooth: bool = False) -> bpy.types.Object:
    mesh = bpy.data.meshes.new(name)
    bm.normal_update()
    bm.to_mesh(mesh)
    bm.free()
    if smooth:
        for poly in mesh.polygons:
            poly.use_smooth = True
    obj = bpy.data.objects.new(name, mesh)
    obj.data.materials.append(mat)
    bpy.context.collection.objects.link(obj)
    return obj


def add_box(
    bm: bmesh.types.BMesh,
    center: tuple[float, float, float],
    size: tuple[float, float, float],
    uv_scale: float = 16.0,
    rot_z: float = 0.0,
) -> None:
    sx, sy, sz = size
    mat = Matrix.Translation(center) @ Matrix.Rotation(rot_z, 4, "Z") @ Matrix.Diagonal((sx, sy, sz, 1.0))
    res = bmesh.ops.create_cube(bm, size=1.0, matrix=mat)
    verts = res["verts"]
    uv_layer = bm.loops.layers.uv.verify()
    vset = set(verts)
    for f in bm.faces:
        if all(v in vset for v in f.verts):
            n = f.normal
            for loop in f.loops:
                co = loop.vert.co
                if abs(n.z) > 0.7:
                    loop[uv_layer].uv = (co.x / uv_scale, co.y / uv_scale)
                elif abs(n.x) > 0.7:
                    loop[uv_layer].uv = (co.y / uv_scale, co.z / uv_scale)
                else:
                    loop[uv_layer].uv = (co.x / uv_scale, co.z / uv_scale)


def make_oct_prism(
    name: str,
    pts_xy: list[tuple[float, float]],
    z0: float,
    z1: float,
    mat: bpy.types.Material,
    uv_scale_u: float = 22.0,
    uv_scale_v: float = 12.0,
) -> bpy.types.Object:
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.verify()
    bot = [bm.verts.new((x, y, z0)) for x, y in pts_xy]
    top = [bm.verts.new((x, y, z1)) for x, y in pts_xy]
    n = len(pts_xy)
    u_acc = 0.0
    for i in range(n):
        j = (i + 1) % n
        seg = math.hypot(pts_xy[j][0] - pts_xy[i][0], pts_xy[j][1] - pts_xy[i][1])
        u0 = u_acc / uv_scale_u
        u1 = (u_acc + seg) / uv_scale_u
        v0 = 0.0
        v1 = (z1 - z0) / uv_scale_v
        f = bm.faces.new((bot[i], bot[j], top[j], top[i]))
        f.loops[0][uv_layer].uv = (u0, v0)
        f.loops[1][uv_layer].uv = (u1, v0)
        f.loops[2][uv_layer].uv = (u1, v1)
        f.loops[3][uv_layer].uv = (u0, v1)
        u_acc += seg
    f_top = bm.faces.new(top)
    for loop in f_top.loops:
        co = loop.vert.co
        loop[uv_layer].uv = (co.x / uv_scale_u, co.y / uv_scale_u)
    f_bot = bm.faces.new(list(reversed(bot)))
    for loop in f_bot.loops:
        co = loop.vert.co
        loop[uv_layer].uv = (co.x / uv_scale_u, co.y / uv_scale_u)
    return link_obj(name, bm, mat, smooth=False)


def build_gomez_morin(tex_dir: Path) -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene

    paths = build_textures(tex_dir)

    mat_curtain = make_textured_mat(
        "Mat_GmWindowGlow",
        paths["curtain"],
        roughness=0.22,
        metallic=0.35,
        emissive_path=paths["curtain_em"],
        emissive_strength=1.35,
    )
    mat_dome = make_textured_mat("Mat_GmDomeMural", paths["dome"], roughness=0.42, metallic=0.22)
    mat_oculus = make_textured_mat("Mat_GmOculusStone", paths["oculus"], roughness=0.78, metallic=0.05)
    mat_drum_murals = make_textured_mat("Mat_GmDrumMurals", paths["drum_murals"], roughness=0.82, metallic=0.03)
    mat_magenta = make_solid_mat("Mat_GmMagentaCube", (0.82, 0.08, 0.42, 1.0), roughness=0.58, metallic=0.06)
    mat_porthole = make_solid_mat("Mat_GmPorthole", (0.06, 0.07, 0.09, 1.0), roughness=0.18, metallic=0.55)
    mat_hvac = make_solid_mat("Mat_GmHvacWhite", (0.88, 0.87, 0.84, 1.0), roughness=0.72, metallic=0.12)
    mat_skylight = make_solid_mat("Mat_GmSkylightGlass", (0.16, 0.24, 0.30, 1.0), roughness=0.18, metallic=0.52)
    mat_concrete = make_textured_mat("Mat_GmConcrete", paths["concrete"], roughness=0.88, metallic=0.04)
    mat_plaza = make_textured_mat("Mat_GmPlaza", paths["plaza"], roughness=0.86, metallic=0.02)
    mat_cantera = make_textured_mat("Mat_GmCanteraCol", paths["cantera_col"], roughness=0.82, metallic=0.02)
    mat_sign = make_textured_mat(
        "Mat_GmSign",
        paths["sign"],
        roughness=0.55,
        metallic=0.15,
        emissive_path=paths["sign"],
        emissive_strength=0.65,
    )
    mat_mural = make_textured_mat("Mat_GmMural", paths["mural"], roughness=0.86, metallic=0.02)
    mat_mural.use_backface_culling = False
    mat_steel = make_solid_mat("Mat_GmDarkSteel", (0.14, 0.16, 0.19, 1.0), roughness=0.48, metallic=0.65)
    mat_bronze = make_solid_mat("Mat_GmBronze", (0.28, 0.24, 0.18, 1.0), roughness=0.38, metallic=0.72)
    mat_velaria = make_solid_mat("Mat_GmVelaria", (0.93, 0.91, 0.87, 1.0), roughness=0.68, metallic=0.02)
    mat_velaria.use_backface_culling = False
    mat_roof = make_solid_mat("Mat_GmRoofMetal", (0.58, 0.59, 0.61, 1.0), roughness=0.58, metallic=0.25)
    mat_lamp = make_solid_mat(
        "Mat_GmLampGlow",
        (1.0, 0.94, 0.78, 1.0),
        roughness=0.2,
        emission=(1.0, 0.76, 0.36, 1.0),
        emission_strength=2.2,
    )

    # 1. Foundation concrete esplanade plaza with -2.0 m buried skirt (Constituyentes front = +Y -> glTF -Z)
    bm_plaza = bmesh.new()
    add_box(bm_plaza, (0.0, 2.0, -0.88), (74.0, 62.0, 2.24), uv_scale=18.0)  # top at Z = +0.24, bot = -2.0
    # Stepped front entry stairs facing Constituyentes (+Y)
    add_box(bm_plaza, (0.0, 33.4, 0.04), (30.0, 1.2, 0.28), uv_scale=10.0)
    add_box(bm_plaza, (0.0, 34.4, -0.06), (30.0, 1.0, 0.20), uv_scale=10.0)
    link_obj("GM_Plaza", bm_plaza, mat_plaza)

    # 2. Iconic octagonal chamfered main pavilion body (from satellite ref 1.40.14!)
    # Centered at (0, -6), wide ~62m x deep ~48m, height 10.8m
    chamf = 11.0
    bx0, bx1 = -31.0, 31.0
    by0, by1 = -30.0, 18.0
    oct_pts = [
        (bx0 + chamf, by0),
        (bx1 - chamf, by0),
        (bx1, by0 + chamf),
        (bx1, by1 - chamf),
        (bx1 - chamf, by1),
        (bx0 + chamf, by1),
        (bx0, by1 - chamf),
        (bx0, by0 + chamf),
    ]
    # Glass curtain-wall ring (emissive warm interior gallery bays!)
    make_oct_prism("GM_CurtainWall", oct_pts, 0.20, 10.6, mat_curtain, uv_scale_u=28.0, uv_scale_v=10.4)

    # Cantilevered pale concrete roof slab + overhanging fascia + recessed dark steel coping
    roof_pts = [
        (bx0 + chamf - 0.6, by0 - 1.4),
        (bx1 - chamf + 0.6, by0 - 1.4),
        (bx1 + 1.4, by0 + chamf - 0.6),
        (bx1 + 1.4, by1 - chamf + 0.6),
        (bx1 - chamf + 0.6, by1 + 1.4),
        (bx0 + chamf - 0.6, by1 + 1.4),
        (bx0 - 1.4, by1 - chamf + 0.6),
        (bx0 - 1.4, by0 + chamf - 0.6),
    ]
    make_oct_prism("GM_RoofOverhang", roof_pts, 10.55, 11.85, mat_concrete, uv_scale_u=16.0, uv_scale_v=4.0)

    # Slight stepped inner roof parapet deck framing the Foucault dome
    deck_pts = [(x * 0.72, (y + 6.0) * 0.72 - 6.0) for x, y in oct_pts]
    make_oct_prism("GM_RoofDeck", deck_pts, 11.8, 12.6, mat_roof, uv_scale_u=18.0, uv_scale_v=4.0)

    # 3. Structural concrete corner cores + dark steel perimeter columns/mullion ribs
    bm_conc = bmesh.new()
    bm_steel = bmesh.new()
    for sx, sy in [(-28.5, -24.5), (28.5, -24.5), (-29.5, 12.5), (29.5, 12.5)]:
        add_box(bm_conc, (sx, sy, 5.4), (5.2, 5.2, 14.8), uv_scale=8.0)  # solid corners down to -2.0
    # Entry canopy overhang beam & steel columns along front Constituyentes facade (+Y)
    add_box(bm_conc, (0.0, 20.6, 5.4), (26.0, 5.8, 0.75), uv_scale=10.0)
    for px in [-11.5, -5.5, 5.5, 11.5]:
        add_box(bm_steel, (px, 23.0, 2.7), (0.48, 0.48, 5.2))
    # External steel structural fins around the front/side glass bays
    for px in [-16.0, -8.0, 0.0, 8.0, 16.0]:
        add_box(bm_steel, (px, 18.25, 5.5), (0.55, 0.75, 10.6))
        add_box(bm_steel, (px, -30.25, 5.5), (0.55, 0.75, 10.6))
    for py in [-16.0, -6.0, 4.0]:
        add_box(bm_steel, (31.25, py, 5.5), (0.75, 0.55, 10.6))
        add_box(bm_steel, (-31.25, py, 5.5), (0.75, 0.55, 10.6))

    # Concrete planter benches & front perimeter bollards along Constituyentes (+Y)
    for bx in [-19.0, -9.0, 9.0, 19.0]:
        add_box(bm_conc, (bx, 28.5, 0.52), (5.4, 1.8, 0.65), uv_scale=6.0)
    for bx in range(-32, 34, 4):
        if -5 <= bx <= 5:
            continue
        add_box(bm_conc, (float(bx), 32.2, 0.68), (0.36, 0.36, 0.92), uv_scale=3.0)

    # Angled roof louver / skylight ribs on rear wing
    for rx in range(-18, 20, 6):
        add_box(bm_steel, (float(rx), -6.0, 12.75), (0.45, 30.0, 0.35))

    link_obj("GM_ConcreteDetails", bm_conc, mat_concrete)
    link_obj("GM_SteelFrame", bm_steel, mat_steel)

    # 4. Central Péndulo de Foucault hemispherical mural dome + white mural drum + portholes + HVAC (gm_04/gm_05!)
    # Explicit cylinder ring UVs so zero wrap-seam smear appears on the lower colorful mural drum
    bm_dome_drum = bmesh.new()
    dr_segs = 20
    dr_bot = [bm_dome_drum.verts.new((math.cos(i / dr_segs * 2 * math.pi) * 14.4, -6.0 + math.sin(i / dr_segs * 2 * math.pi) * 14.4, 12.3)) for i in range(dr_segs)]
    dr_top = [bm_dome_drum.verts.new((math.cos(i / dr_segs * 2 * math.pi) * 14.2, -6.0 + math.sin(i / dr_segs * 2 * math.pi) * 14.2, 15.1)) for i in range(dr_segs)]
    uv_layer = bm_dome_drum.loops.layers.uv.verify()
    for i in range(dr_segs):
        j = (i + 1) % dr_segs
        f = bm_dome_drum.faces.new((dr_bot[i], dr_bot[j], dr_top[j], dr_top[i]))
        u0, u1 = i / dr_segs, (i + 1) / dr_segs
        f.loops[0][uv_layer].uv = (u0, 0.0)
        f.loops[1][uv_layer].uv = (u1, 0.0)
        f.loops[2][uv_layer].uv = (u1, 1.0)
        f.loops[3][uv_layer].uv = (u0, 1.0)
    bm_dome_drum.faces.new(dr_top)
    link_obj("GM_DomeDrum", bm_dome_drum, mat_drum_murals, smooth=True)

    # Ring of dark round porthole windows + white rooftop HVAC units along the circular drum rim (gm_04/gm_05!)
    bm_ports = bmesh.new()
    bm_hvac = bmesh.new()
    for k in range(12):
        th = (k / 12.0) * math.pi * 2.0
        px = math.cos(th) * 12.95
        py = -6.0 + math.sin(th) * 12.95
        # Dark recessed porthole disc facing outward radially
        rot_m = Matrix.Translation((px, py, 15.15)) @ Matrix.Rotation(th, 4, "Z") @ Matrix.Rotation(math.pi * 0.5, 4, "Y")
        bmesh.ops.create_cone(
            bm_ports, cap_ends=True, segments=10, radius1=0.82, radius2=0.82, depth=0.36, matrix=rot_m
        )
        # Alternating white rooftop HVAC box & curved duct shroud on outer drum terrace
        if k % 2 == 0:
            hx = math.cos(th + 0.24) * 13.75
            hy = -6.0 + math.sin(th + 0.24) * 13.75
            add_box(bm_hvac, (hx, hy, 15.35), (1.7, 1.35, 0.95), uv_scale=4.0, rot_z=th + 0.24)
    # White circular terrace coping collar
    bmesh.ops.create_cone(
        bm_hvac, cap_ends=True, segments=20, radius1=14.6, radius2=14.6, depth=0.35,
        matrix=Matrix.Translation((0.0, -6.0, 14.95)),
    )
    link_obj("GM_DrumPortholes", bm_ports, mat_porthole)
    link_obj("GM_DrumHvac", bm_hvac, mat_hvac)

    # Hemisphere dome shell (20x7 segments -> crisp low-poly curve!)
    bm_dome = bmesh.new()
    segs, rings = 20, 7
    rad = 12.6
    cz_base = 15.0
    ring_verts = []
    for r_i in range(rings + 1):
        phi = (r_i / rings) * (math.pi * 0.48)
        rr = rad * math.cos(phi)
        zz = cz_base + rad * 0.72 * math.sin(phi)
        row = []
        for s_i in range(segs):
            th = (s_i / segs) * (math.pi * 2.0)
            row.append(bm_dome.verts.new((math.cos(th) * rr, -6.0 + math.sin(th) * rr, zz)))
        ring_verts.append(row)
    uv_l = bm_dome.loops.layers.uv.verify()
    for r_i in range(rings):
        for s_i in range(segs):
            sn = (s_i + 1) % segs
            f = bm_dome.faces.new((
                ring_verts[r_i][s_i],
                ring_verts[r_i][sn],
                ring_verts[r_i + 1][sn],
                ring_verts[r_i + 1][s_i],
            ))
            # Center primary mural portrait straight toward front-3/4 (+X, +Y -> glTF +X, -Z)
            u0 = (s_i / segs) + 0.14
            u1 = ((s_i + 1) / segs) + 0.14
            v0, v1 = r_i / rings, (r_i + 1) / rings
            f.loops[0][uv_l].uv = (u0, v0)
            f.loops[1][uv_l].uv = (u1, v0)
            f.loops[2][uv_l].uv = (u1, v1)
            f.loops[3][uv_l].uv = (u0, v1)
    link_obj("GM_FoucaultDome", bm_dome, mat_dome, smooth=True)

    # Top sculpted stone face/relief oculus cylinder (explicit clean UVs, gm_05.png!)
    bm_oc = bmesh.new()
    oc_segs = 12
    oc_z0 = cz_base + rad * 0.72 - 0.6
    oc_z1 = oc_z0 + 2.8
    oc_bot = [bm_oc.verts.new((math.cos(i / oc_segs * 2 * math.pi) * 2.45, -6.0 + math.sin(i / oc_segs * 2 * math.pi) * 2.45, oc_z0)) for i in range(oc_segs)]
    oc_top = [bm_oc.verts.new((math.cos(i / oc_segs * 2 * math.pi) * 2.30, -6.0 + math.sin(i / oc_segs * 2 * math.pi) * 2.30, oc_z1)) for i in range(oc_segs)]
    uv_oc = bm_oc.loops.layers.uv.verify()
    for i in range(oc_segs):
        j = (i + 1) % oc_segs
        f = bm_oc.faces.new((oc_bot[i], oc_bot[j], oc_top[j], oc_top[i]))
        u0, u1 = i / oc_segs, (i + 1) / oc_segs
        f.loops[0][uv_oc].uv = (u0, 0.0)
        f.loops[1][uv_oc].uv = (u1, 0.0)
        f.loops[2][uv_oc].uv = (u1, 1.0)
        f.loops[3][uv_oc].uv = (u0, 1.0)
    bm_oc.faces.new(oc_top)
    link_obj("GM_OculusRelief", bm_oc, mat_oculus, smooth=True)

    # Iconic hot-pink / magenta vertical corner cube on curved rear flank (gm_02.png, gm_05.png!)
    bm_mag = bmesh.new()
    add_box(bm_mag, (27.5, -26.5, 4.2), (8.2, 6.2, 10.6), uv_scale=8.0, rot_z=-0.22)
    link_obj("GM_MagentaCube", bm_mag, mat_magenta)

    # Sweeping curved dark-steel ribbed glass skylight roof wing beside the drum (gm_05.png lower right!)
    bm_sky = bmesh.new()
    bm_sky_rib = bmesh.new()
    sky_segs = 8
    for i in range(sky_segs):
        t0 = i / sky_segs
        t1 = (i + 1) / sky_segs
        a0 = -0.35 + t0 * 0.85
        a1 = -0.35 + t1 * 0.85
        r_in, r_out = 15.2, 23.0
        z_in, z_out = 13.45, 12.68
        v0 = bm_sky.verts.new((math.cos(a0) * r_in, -6.0 + math.sin(a0) * r_in, z_in))
        v1 = bm_sky.verts.new((math.cos(a1) * r_in, -6.0 + math.sin(a1) * r_in, z_in))
        v2 = bm_sky.verts.new((math.cos(a1) * r_out, -6.0 + math.sin(a1) * r_out, z_out))
        v3 = bm_sky.verts.new((math.cos(a0) * r_out, -6.0 + math.sin(a0) * r_out, z_out))
        bm_sky.faces.new((v0, v1, v2, v3))
        # Steel louver rib along each arc divider
        mx = math.cos(a0) * (0.5 * (r_in + r_out))
        my = -6.0 + math.sin(a0) * (0.5 * (r_in + r_out))
        add_box(bm_sky_rib, (mx, my, 0.5 * (z_in + z_out) + 0.08), (r_out - r_in + 0.4, 0.28, 0.22), rot_z=a0)
    mat_skylight.use_backface_culling = False
    link_obj("GM_SkylightRoof", bm_sky, mat_skylight)
    link_obj("GM_SkylightRibs", bm_sky_rib, mat_steel)

    # 5. Bold main entrance sign fascia facing Constituyentes (+Y -> glTF -Z)
    bm_sign = bmesh.new()
    sx0, sx1 = -11.8, 11.8
    sy_f = 23.58
    sz0, sz1 = 5.05, 7.65
    v0 = bm_sign.verts.new((sx1, sy_f, sz0))
    v1 = bm_sign.verts.new((sx0, sy_f, sz0))
    v2 = bm_sign.verts.new((sx0, sy_f, sz1))
    v3 = bm_sign.verts.new((sx1, sy_f, sz1))
    f = bm_sign.faces.new((v0, v1, v2, v3))
    uv_s = bm_sign.loops.layers.uv.verify()
    # Viewed from +Y looking toward -Y: left is +X, right is -X
    f.loops[0][uv_s].uv = (0.0, 0.0)
    f.loops[1][uv_s].uv = (1.0, 0.0)
    f.loops[2][uv_s].uv = (1.0, 1.0)
    f.loops[3][uv_s].uv = (0.0, 1.0)
    link_obj("GM_SignFront", bm_sign, mat_sign)

    bm_sign_back = bmesh.new()
    add_box(bm_sign_back, (0.0, 23.30, 6.35), (24.0, 0.48, 2.85))
    link_obj("GM_SignBacking", bm_sign_back, mat_steel)

    # 6. White peaked tensile fabric velaria shade canopy on Constituyentes plaza (ref 1.46.03, 1.47.12!)
    bm_vel = bmesh.new()
    bm_vel_poles = bmesh.new()
    for cx, cy in [(-18.5, 22.8), (18.5, 22.8)]:
        peak = bm_vel.verts.new((cx, cy, 5.8))
        corners = [
            bm_vel.verts.new((cx - 5.2, cy - 4.0, 3.35)),
            bm_vel.verts.new((cx + 5.2, cy - 4.0, 3.35)),
            bm_vel.verts.new((cx + 5.2, cy + 4.0, 3.35)),
            bm_vel.verts.new((cx - 5.2, cy + 4.0, 3.35)),
        ]
        for i in range(4):
            j = (i + 1) % 4
            bm_vel.faces.new((corners[i], corners[j], peak))
        # Corner steel support masts
        for ox, oy in [(-5.0, -3.8), (5.0, -3.8), (5.0, 3.8), (-5.0, 3.8)]:
            bmesh.ops.create_cone(
                bm_vel_poles,
                cap_ends=True,
                segments=6,
                radius1=0.14,
                radius2=0.10,
                depth=3.35,
                matrix=Matrix.Translation((cx + ox, cy + oy, 1.85)),
            )
    link_obj("GM_Velaria", bm_vel, mat_velaria)
    link_obj("GM_VelariaMasts", bm_vel_poles, mat_steel)

    # 7. Curved cultural mural accent wall flanking the front plaza (ref 1.47.02!)
    bm_mural = bmesh.new()
    uv_m = bm_mural.loops.layers.uv.verify()
    m_pts = [(-33.5, 16.5), (-30.0, 21.0), (-24.5, 24.5), (-18.0, 25.0)]
    for i in range(len(m_pts) - 1):
        ax, ay = m_pts[i]
        bx, by = m_pts[i + 1]
        v0 = bm_mural.verts.new((ax, ay, 0.2))
        v1 = bm_mural.verts.new((bx, by, 0.2))
        v2 = bm_mural.verts.new((bx, by, 4.6))
        v3 = bm_mural.verts.new((ax, ay, 4.6))
        f = bm_mural.faces.new((v0, v1, v2, v3))
        u0, u1 = i / (len(m_pts) - 1), (i + 1) / (len(m_pts) - 1)
        f.loops[0][uv_m].uv = (u0, 0.0)
        f.loops[1][uv_m].uv = (u1, 0.0)
        f.loops[2][uv_m].uv = (u1, 1.0)
        f.loops[3][uv_m].uv = (u0, 1.0)
    link_obj("GM_MuralWall", bm_mural, mat_mural)

    # 8. Monumental fluted pink-cantera column + bronze statue on front-west plaza (ref 1.47.02!)
    col_x, col_y = -25.5, 28.0
    bm_col = bmesh.new()
    # Stepped square pedestal
    add_box(bm_col, (col_x, col_y, 1.15), (3.4, 3.4, 1.9), uv_scale=4.0)
    add_box(bm_col, (col_x, col_y, 2.75), (2.5, 2.5, 1.6), uv_scale=4.0)
    # Fluted column shaft
    res = bmesh.ops.create_cone(
        bm_col,
        cap_ends=True,
        segments=12,
        radius1=0.92,
        radius2=0.76,
        depth=9.8,
        matrix=Matrix.Translation((col_x, col_y, 8.4)),
    )
    uv_c = bm_col.loops.layers.uv.verify()
    cverts = set(res["verts"])
    for f in bm_col.faces:
        if all(v in cverts for v in f.verts):
            for loop in f.loops:
                co = loop.vert.co
                ang = math.atan2(co.y - col_y, co.x - col_x)
                loop[uv_c].uv = ((ang / (2 * math.pi)) + 0.5, (co.z - 3.5) / 6.0)
    # Corinthian capital slab
    add_box(bm_col, (col_x, col_y, 13.55), (2.25, 2.25, 0.72), uv_scale=4.0)
    link_obj("GM_CanteraColumn", bm_col, mat_cantera, smooth=False)

    # Bronze figure perched cleanly on the capital
    bm_stat = bmesh.new()
    bmesh.ops.create_cone(
        bm_stat, cap_ends=True, segments=8, radius1=0.62, radius2=0.45, depth=2.5,
        matrix=Matrix.Translation((col_x, col_y, 15.15)),
    )
    bmesh.ops.create_icosphere(
        bm_stat, subdivisions=1, radius=0.38,
        matrix=Matrix.Translation((col_x, col_y, 16.65)),
    )
    link_obj("GM_BronzeStatue", bm_stat, mat_bronze, smooth=True)

    # 9. Sleek modern cylindrical plaza lamp bollards (ref 1.47.02!)
    bm_lpole = bmesh.new()
    bm_lhead = bmesh.new()
    for lx, ly in [(-14.0, 29.8), (-6.2, 29.8), (6.2, 29.8), (14.0, 29.8), (-21.0, 30.8), (21.0, 30.8)]:
        bmesh.ops.create_cone(
            bm_lpole, cap_ends=True, segments=8, radius1=0.20, radius2=0.18, depth=3.6,
            matrix=Matrix.Translation((lx, ly, 2.0)),
        )
        bmesh.ops.create_cone(
            bm_lhead, cap_ends=True, segments=8, radius1=0.22, radius2=0.22, depth=1.15,
            matrix=Matrix.Translation((lx, ly, 4.35)),
        )
    link_obj("GM_LampPoles", bm_lpole, mat_steel)
    link_obj("GM_LampGlobes", bm_lhead, mat_lamp)

    # Report exact stats in glTF Y-up coordinates too
    depsgraph = bpy.context.evaluated_depsgraph_get()
    total_tris = 0
    xs, ys, zs = [], [], []
    for obj in scene.objects:
        if obj.type != "MESH":
            continue
        eval_obj = obj.evaluated_get(depsgraph)
        me = eval_obj.to_mesh()
        me.calc_loop_triangles()
        total_tris += len(me.loop_triangles)
        for v in me.vertices:
            wco = obj.matrix_world @ v.co
            xs.append(wco.x)
            ys.append(wco.y)
            zs.append(wco.z)
        eval_obj.to_mesh_clear()

    print(f"[GM] Total triangles: {total_tris}")
    print(
        f"[GM] Blender bbox (Z-up, +Y front): "
        f"X={min(xs):.2f}..{max(xs):.2f} ({max(xs)-min(xs):.2f}m)  "
        f"Y={min(ys):.2f}..{max(ys):.2f} ({max(ys)-min(ys):.2f}m)  "
        f"Z={min(zs):.2f}..{max(zs):.2f} ({max(zs)-min(zs):.2f}m)"
    )
    print(
        f"[GM] glTF Y-up expected bbox (-Z front): "
        f"X={min(xs):.2f}..{max(xs):.2f}  Y={min(zs):.2f}..{max(zs):.2f}  Z={-max(ys):.2f}..{-min(ys):.2f}"
    )

    # Export clean GLB (Y-up, packed crisp textures, zero cameras/lights)
    OUT_GLB.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=str(OUT_GLB),
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        use_selection=False,
    )
    print(f"[GM] Exported {OUT_GLB} ({OUT_GLB.stat().st_size:,} bytes)")

    # -----------------------------------------------------------------------
    # Render 3 fast Shenmue-dusk preview PNGs via EEVEE Next
    # -----------------------------------------------------------------------
    PREVIEW_DIR.mkdir(parents=True, exist_ok=True)

    # Dusk world shader (indigo zenith -> mauve -> warm peach horizon)
    world = bpy.data.worlds.new("DuskWorld")
    scene.world = world
    world.use_nodes = True
    wnt = world.node_tree
    wnt.nodes.clear()
    wout = wnt.nodes.new("ShaderNodeOutputWorld")
    bg = wnt.nodes.new("ShaderNodeBackground")
    bg.inputs["Strength"].default_value = 1.05
    tc = wnt.nodes.new("ShaderNodeTexCoord")
    sep = wnt.nodes.new("ShaderNodeSeparateXYZ")
    ramp = wnt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = 0.0
    ramp.color_ramp.elements[0].color = (0.98, 0.56, 0.30, 1.0)
    mid = ramp.color_ramp.elements.new(0.18)
    mid.color = (0.54, 0.25, 0.45, 1.0)
    ramp.color_ramp.elements[1].position = 0.55
    ramp.color_ramp.elements[1].color = (0.12, 0.09, 0.26, 1.0)
    wnt.links.new(tc.outputs["Generated"], sep.inputs["Vector"])
    wnt.links.new(sep.outputs["Z"], ramp.inputs["Fac"])
    wnt.links.new(ramp.outputs["Color"], bg.inputs["Color"])
    wnt.links.new(bg.outputs["Background"], wout.inputs["Surface"])

    # Warm low sunset sun + cool violet fill
    def add_sun(name: str, rot: tuple[float, float, float], color: tuple[float, float, float], energy: float):
        ldata = bpy.data.lights.new(name, type="SUN")
        ldata.color = color
        ldata.energy = energy
        lobj = bpy.data.objects.new(name, ldata)
        lobj.rotation_euler = rot
        bpy.context.collection.objects.link(lobj)

    add_sun("Sun_Sunset", (math.radians(74), 0.0, math.radians(142)), (1.0, 0.62, 0.34), 3.6)
    add_sun("Sun_CoolFill", (math.radians(52), 0.0, math.radians(-35)), (0.48, 0.42, 0.85), 0.95)

    cam_data = bpy.data.cameras.new("PreviewCam")
    cam_data.lens = 28.0
    cam_obj = bpy.data.objects.new("PreviewCam", cam_data)
    bpy.context.collection.objects.link(cam_obj)
    scene.camera = cam_obj

    scene.render.engine = "BLENDER_EEVEE_NEXT"
    scene.render.resolution_x = 960
    scene.render.resolution_y = 540
    scene.render.image_settings.file_format = "PNG"
    scene.eevee.taa_render_samples = 16

    def aim_and_render(fname: str, pos: tuple[float, float, float], target: tuple[float, float, float], lens: float = 28.0):
        cam_data.lens = lens
        cam_obj.location = Vector(pos)
        direction = Vector(target) - Vector(pos)
        cam_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
        out = PREVIEW_DIR / fname
        scene.render.filepath = str(out)
        bpy.ops.render.render(write_still=True)
        print(f"[PREVIEW] Saved {out} ({out.stat().st_size:,} bytes)")

    aim_and_render("gomez_morin_front34.png", (52.0, 74.0, 20.0), (-2.0, 8.0, 7.0), lens=30.0)
    aim_and_render("gomez_morin_rear34.png", (-58.0, -68.0, 26.0), (0.0, -4.0, 7.5), lens=28.0)
    aim_and_render("gomez_morin_aerial.png", (56.0, 62.0, 56.0), (0.0, 2.0, 6.0), lens=28.0)


def main() -> None:
    with tempfile.TemporaryDirectory(prefix="q3d_gm_") as td:
        build_gomez_morin(Path(td))


if __name__ == "__main__":
    main()
