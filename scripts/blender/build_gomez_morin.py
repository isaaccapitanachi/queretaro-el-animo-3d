#!/usr/bin/env python3
"""
Etapa 8 — Complete faithful Blender 4.5 LTS rebuild of:
  Centro Educativo y Cultural Manuel Gómez Morín (square steel-and-glass DONUT pavilion)

Matched directly to real aerial & street photos in refs/Refs_Alameda-GomezMorin/nuevas refs gomez morin/:
  - 2.42.52, 2.46.01, 2.57.20, 2.59.43, 3.03.24

Architecture:
  - ~70 x 70 m square steel-and-glass pavilion (NO dome on top — Péndulo dome is standalone!)
  - Huge open circular central courtyard (diameter ~34 m) with compass-star stone floor,
    sage-green colonnade, curved pale-concrete torus ring roof overhang, and
    4 crisp white ribbed sail panels fanning into the 4 corners of the square roof
  - Continuous floor-to-ceiling tinted glass curtain wall with dark steel mullions &
    warm amber interior glow (`Mat_GmWindowGlow`) on all 4 facades (gently bowed N/S)
  - Flanking white peaked tensile velaria canopies on west & east aprons
  - Tall HOLLOW hot-pink/magenta walkthrough archway portal (`3.03.24`) facing the Péndulo dome,
    flanked by low colorful mural wall & green railing
  - Illuminated `CENTRO CULTURAL / MANUEL GOMEZ MORIN` sign (`Mat_GmSign`) facing Constituyentes
  - Concrete esplanade plaza base with `-2.0 m` buried skirt for DEM slope seating

Coordinate convention (Blender Z-up, +Y front -> glTF Y-up, -Z front):
  - Front (Av. Constituyentes): Blender +Y -> glTF -Z
  - Rear (toward Péndulo dome & Estadio): Blender -Y -> glTF +Z
  - Up: Blender +Z -> glTF +Y

Output:
  - public/models/gomez_morin.glb (< 300 KB)
  - 3 preview PNGs in Q3D_PREVIEW_DIR:
      gm_v2_front34.png, gm_v2_aerial_donut.png, gm_v2_pink_portal.png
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
# Pure-Python PNG writer + crisp PS1 pixel texture generators
# ---------------------------------------------------------------------------

def write_png_rgba(path: Path, arr: np.ndarray) -> None:
    h, w, _ = arr.shape
    raw = b"".join(b"\x00" + arr[y].tobytes() for y in range(h))

    def chunk(tag: bytes, data: bytes) -> bytes:
        crc = zlib.crc32(tag + data) & 0xFFFFFFFF
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", crc)

    ihdr = struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0)
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b"")
    path.write_bytes(png)


FONT_5X7 = {
    "A": ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
    "C": ["01111", "10000", "10000", "10000", "10000", "10000", "01111"],
    "D": ["11110", "10001", "10001", "10001", "10001", "10001", "11110"],
    "E": ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
    "G": ["01111", "10000", "10000", "10111", "10001", "10001", "01110"],
    "I": ["11111", "00100", "00100", "00100", "00100", "00100", "11111"],
    "L": ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
    "M": ["10001", "11011", "10101", "10101", "10001", "10001", "10001"],
    "N": ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
    "O": ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
    "R": ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
    "S": ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
    "T": ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
    "U": ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
    "Z": ["11111", "00001", "00010", "00100", "01000", "10000", "11111"],
    " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
}


def draw_text(img: np.ndarray, text: str, x0: int, y0: int, scale: int, color: tuple[int, int, int, int]) -> None:
    x = x0
    h, w, _ = img.shape
    for ch in text.upper():
        for ry, row in enumerate(FONT_5X7.get(ch, FONT_5X7[" "])):
            for rx, bit in enumerate(row):
                if bit == "1":
                    ys, xs = y0 + ry * scale, x + rx * scale
                    if 0 <= ys < h and 0 <= xs < w:
                        img[ys : min(h, ys + scale), xs : min(w, xs + scale)] = color
        x += 6 * scale


def build_textures(tex_dir: Path) -> dict[str, Path]:
    rng = np.random.default_rng(202607)
    paths: dict[str, Path] = {}

    # 1. Steel-and-glass curtain wall (256x128: tall dark-steel mullions + tinted dusk glass + warm library glow)
    w, h = 256, 128
    cw = np.zeros((h, w, 4), dtype=np.uint8)
    cw_em = np.zeros((h, w, 4), dtype=np.uint8)
    cw_em[:, :, 3] = 255
    for y in range(h):
        t = y / (h - 1)
        cw[y, :, :] = (int(44 + 26 * (1 - t)), int(56 + 26 * (1 - t)), int(68 + 28 * (1 - t)), 255)
    cols, rows = 20, 3
    cell_w, cell_h = w // cols, h // rows
    for ry in range(rows):
        for cx in range(cols):
            x0, x1 = cx * cell_w + 2, (cx + 1) * cell_w - 1
            y0, y1 = ry * cell_h + 3, (ry + 1) * cell_h - 2
            dv = int(rng.integers(-8, 12))
            cw[y0:y1, x0:x1, :3] = np.clip(cw[y0:y1, x0:x1, :3].astype(np.int16) + dv, 20, 160).astype(np.uint8)
            lit = (cx * 5 + ry * 7) % 4 == 0 or (ry == 2 and cx % 3 == 1)
            if lit:
                warm = (244, 188, 96) if (cx + ry) % 2 == 0 else (255, 214, 134)
                cw[y0 + 1 : y1 - 1, x0 + 1 : x1 - 1, :3] = (int(warm[0] * 0.72), int(warm[1] * 0.72), int(warm[2] * 0.72))
                cw_em[y0 + 1 : y1 - 1, x0 + 1 : x1 - 1, :3] = warm
    steel = (30, 34, 38, 255)
    for ry in range(rows + 1):
        yy = min(h - 1, ry * cell_h)
        cw[max(0, yy - 2) : min(h, yy + 3), :] = steel
        cw_em[max(0, yy - 2) : min(h, yy + 3), :, :3] = 0
    for cx in range(cols + 1):
        xx = min(w - 1, cx * cell_w)
        cw[:, max(0, xx - 1) : min(w, xx + 2)] = steel
        cw_em[:, max(0, xx - 1) : min(w, xx + 2), :3] = 0
    p = tex_dir / "gm_curtain.png"
    write_png_rgba(p, cw)
    paths["curtain"] = p
    p_em = tex_dir / "gm_curtain_em.png"
    write_png_rgba(p_em, cw_em)
    paths["curtain_em"] = p_em

    # 2. Central courtyard compass-star radial paving (128x128, ref 2.46.01!)
    s = 128
    pat = np.full((s, s, 4), (214, 208, 198, 255), dtype=np.uint8)
    for y in range(s):
        for x in range(s):
            dx, dy = (x - 63.5) / 64.0, (y - 63.5) / 64.0
            r = math.hypot(dx, dy)
            ang = math.atan2(dy, dx)
            # 8-pointed compass star + concentric rings
            star = 0.56 + 0.24 * math.cos(ang * 8.0)
            if r < 0.20:
                pat[y, x, :3] = (108, 106, 102)
            elif r < star:
                if (int((ang + math.pi) / (math.pi / 4.0)) % 2) == 0:
                    pat[y, x, :3] = (68, 72, 76)
                else:
                    pat[y, x, :3] = (218, 212, 202)
            elif 0.80 < r < 0.88:
                pat[y, x, :3] = (128, 126, 120)
            if x % 16 == 0 or y % 16 == 0:
                pat[y, x, :3] = (pat[y, x, :3].astype(np.int16) * 84 // 100).astype(np.uint8)
    noise = rng.integers(-6, 7, size=(s, s, 1))
    pat[:, :, :3] = np.clip(pat[:, :, :3].astype(np.int16) + noise, 40, 240).astype(np.uint8)
    p = tex_dir / "gm_patio_star.png"
    write_png_rgba(p, pat)
    paths["patio"] = p

    # 3. White ribbed corner sail canopy texture (64x64, ref 2.57.20!)
    sail = np.full((64, 64, 4), (236, 234, 228, 255), dtype=np.uint8)
    for x in range(0, 64, 6):
        sail[:, x : x + 1, :3] = (196, 198, 202)
    sail[0:2, :, :3] = (160, 162, 166)
    sail[62:64, :, :3] = (160, 162, 166)
    p = tex_dir / "gm_sail.png"
    write_png_rgba(p, sail)
    paths["sail"] = p

    # 4. Outer wavy stone plaza apron (128x128, ref 2.42.52 / 2.57.20!)
    pl = np.full((s, s, 4), (186, 180, 170, 255), dtype=np.uint8)
    for y in range(s):
        for x in range(s):
            wave = math.sin(x * 0.12 + y * 0.05) * 10
            if (int(y + wave) % 32) < 8:
                pl[y, x, :3] = (146, 140, 132)
            if x % 16 == 0 or y % 16 == 0:
                pl[y, x, :3] = (118, 114, 108)
    noise = rng.integers(-7, 8, size=(s, s, 1))
    pl[:, :, :3] = np.clip(pl[:, :, :3].astype(np.int16) + noise, 65, 235).astype(np.uint8)
    p = tex_dir / "gm_plaza.png"
    write_png_rgba(p, pl)
    paths["plaza"] = p

    # 5. Roof membrane concrete gray (128x128, ref 2.46.01 / 2.57.20!)
    rf = np.full((s, s, 4), (174, 176, 178, 255), dtype=np.uint8)
    for y in range(0, s, 32):
        rf[y : y + 2, :, :3] = (138, 140, 144)
    for x in range(0, s, 32):
        rf[:, x : x + 1, :3] = (148, 150, 154)
    noise = rng.integers(-8, 9, size=(s, s, 1))
    rf[:, :, :3] = np.clip(rf[:, :, :3].astype(np.int16) + noise, 90, 225).astype(np.uint8)
    p = tex_dir / "gm_roof.png"
    write_png_rgba(p, rf)
    paths["roof"] = p

    # 6. Colorful low mural wall flanking the hot-pink portal (256x64, ref 3.03.24!)
    mu = np.full((64, 256, 4), (168, 92, 162, 255), dtype=np.uint8)
    for x in range(256):
        for y in range(64):
            sw = math.sin(x * 0.08 + y * 0.09)
            if x < 96:
                mu[y, x, :3] = (206, 134, 62) if sw > 0.25 else (92, 54, 42)
                if y < 26 and math.sin(x * 0.22) > 0.4:
                    mu[y, x, :3] = (226, 184, 132)
            elif x < 176:
                # Iconic purple/magenta swirl mural band seen right under green railing in 3.03.24!
                mu[y, x, :3] = (196, 118, 186) if sw > 0.0 else (142, 68, 134)
                if abs(math.sin((x - 136) * 0.14) - (y - 32) / 26.0) < 0.28:
                    mu[y, x, :3] = (74, 34, 66)
            else:
                mu[y, x, :3] = (62, 144, 162) if sw > 0.2 else (196, 152, 86)
    p = tex_dir / "gm_mural.png"
    write_png_rgba(p, mu)
    paths["mural"] = p

    # 7. Crisp illuminated signage banner (256x64)
    sg = np.full((64, 256, 4), (26, 30, 36, 255), dtype=np.uint8)
    sg[0:4, :] = (212, 162, 68, 255)
    sg[60:64, :] = (208, 56, 118, 255)
    draw_text(sg, "CENTRO CULTURAL", 38, 12, 2, (238, 214, 168, 255))
    draw_text(sg, "MANUEL GOMEZ MORIN", 20, 36, 2, (255, 252, 244, 255))
    p = tex_dir / "gm_sign.png"
    write_png_rgba(p, sg)
    paths["sign"] = p

    return paths


# ---------------------------------------------------------------------------
# Material & geometry helpers
# ---------------------------------------------------------------------------

def load_img(path: Path) -> bpy.types.Image:
    img = bpy.data.images.load(str(path), check_existing=True)
    img.pack()
    return img


def make_tex_mat(
    name: str,
    diff: Path,
    roughness: float = 0.80,
    metallic: float = 0.05,
    emissive: Path | None = None,
    em_strength: float = 0.0,
    double_sided: bool = False,
) -> bpy.types.Material:
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    mat.use_backface_culling = not double_sided
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = load_img(diff)
    tex.interpolation = "Closest"
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])

    if emissive and em_strength > 0:
        etex = nt.nodes.new("ShaderNodeTexImage")
        etex.image = load_img(emissive)
        etex.interpolation = "Closest"
        nt.links.new(etex.outputs["Color"], bsdf.inputs["Emission Color"])
        bsdf.inputs["Emission Strength"].default_value = em_strength
    return mat


def make_solid_mat(
    name: str,
    rgba: tuple[float, float, float, float],
    roughness: float = 0.72,
    metallic: float = 0.08,
    emission: tuple[float, float, float, float] | None = None,
    em_strength: float = 0.0,
    double_sided: bool = False,
) -> bpy.types.Material:
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    mat.use_backface_culling = not double_sided
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = rgba
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if emission and em_strength > 0:
        bsdf.inputs["Emission Color"].default_value = emission
        bsdf.inputs["Emission Strength"].default_value = em_strength
    return mat


def link_obj(name: str, bm: bmesh.types.BMesh, mat: bpy.types.Material, smooth: bool = False) -> bpy.types.Object:
    mesh = bpy.data.meshes.new(name)
    bm.normal_update()
    bm.to_mesh(mesh)
    bm.free()
    if smooth:
        for p in mesh.polygons:
            p.use_smooth = True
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
    uv_l = bm.loops.layers.uv.verify()
    vset = set(res["verts"])
    for f in bm.faces:
        if all(v in vset for v in f.verts):
            n = f.normal
            for loop in f.loops:
                co = loop.vert.co
                if abs(n.z) > 0.7:
                    loop[uv_l].uv = (co.x / uv_scale, co.y / uv_scale)
                elif abs(n.x) > 0.7:
                    loop[uv_l].uv = (co.y / uv_scale, co.z / uv_scale)
                else:
                    loop[uv_l].uv = (co.x / uv_scale, co.z / uv_scale)


def add_uv_quad(
    bm: bmesh.types.BMesh,
    p0: tuple[float, float, float],
    p1: tuple[float, float, float],
    p2: tuple[float, float, float],
    p3: tuple[float, float, float],
    u0: float, v0: float, u1: float, v1: float,
) -> None:
    uv_l = bm.loops.layers.uv.verify()
    f = bm.faces.new((bm.verts.new(p0), bm.verts.new(p1), bm.verts.new(p2), bm.verts.new(p3)))
    f.loops[0][uv_l].uv = (u0, v0)
    f.loops[1][uv_l].uv = (u1, v0)
    f.loops[2][uv_l].uv = (u1, v1)
    f.loops[3][uv_l].uv = (u0, v1)


def build_gomez_morin(tex_dir: Path) -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    paths = build_textures(tex_dir)

    mat_curtain = make_tex_mat(
        "Mat_GmWindowGlow", paths["curtain"], roughness=0.22, metallic=0.38,
        emissive=paths["curtain_em"], em_strength=1.35, double_sided=True,
    )
    mat_patio = make_tex_mat("Mat_GmPatioStar", paths["patio"], roughness=0.84, metallic=0.02)
    mat_sail = make_tex_mat("Mat_GmSailWhite", paths["sail"], roughness=0.64, metallic=0.04, double_sided=True)
    mat_plaza = make_tex_mat("Mat_GmPlaza", paths["plaza"], roughness=0.86, metallic=0.02)
    mat_roof = make_tex_mat("Mat_GmRoofDeck", paths["roof"], roughness=0.78, metallic=0.08, double_sided=True)
    mat_mural = make_tex_mat("Mat_GmMural", paths["mural"], roughness=0.84, metallic=0.02, double_sided=True)
    mat_sign = make_tex_mat(
        "Mat_GmSign", paths["sign"], roughness=0.52, metallic=0.14,
        emissive=paths["sign"], em_strength=0.75,
    )
    mat_ring = make_solid_mat("Mat_GmRingConcrete", (0.80, 0.79, 0.76, 1.0), roughness=0.76, metallic=0.06)
    mat_steel = make_solid_mat("Mat_GmDarkSteel", (0.14, 0.16, 0.19, 1.0), roughness=0.46, metallic=0.66)
    mat_col_green = make_solid_mat("Mat_GmColGreen", (0.36, 0.48, 0.34, 1.0), roughness=0.62, metallic=0.18)
    mat_magenta = make_solid_mat("Mat_GmPinkPortal", (0.76, 0.08, 0.34, 1.0), roughness=0.52, metallic=0.05)
    mat_grass = make_solid_mat("Mat_GmLawn", (0.28, 0.44, 0.22, 1.0), roughness=0.94, metallic=0.0)
    mat_velaria = make_solid_mat("Mat_GmVelaria", (0.94, 0.93, 0.90, 1.0), roughness=0.66, metallic=0.02, double_sided=True)
    mat_fence = make_solid_mat("Mat_GmGreenFence", (0.28, 0.42, 0.24, 1.0), roughness=0.56, metallic=0.42)
    mat_lamp = make_solid_mat(
        "Mat_GmLampGlow", (1.0, 0.94, 0.78, 1.0), roughness=0.2,
        emission=(1.0, 0.76, 0.36, 1.0), em_strength=2.4,
    )

    # 1. Wavy outer plaza esplanade with -2.0 m buried skirt (fits ~86 x 84 m inside u[25..110], v[-12..72])
    bm_plaza = bmesh.new()
    add_box(bm_plaza, (0.0, 0.0, -0.92), (86.0, 82.0, 2.16), uv_scale=18.0)  # top Z = +0.16, bot Z = -2.0
    link_obj("GM_PlazaBase", bm_plaza, mat_plaza)

    # Flanking green lawn strips under east & west velarias (ref 2.57.20!)
    bm_lawn = bmesh.new()
    add_box(bm_lawn, (-39.0, 0.0, 0.19), (7.6, 48.0, 0.08), uv_scale=8.0)
    add_box(bm_lawn, (39.0, 0.0, 0.19), (7.6, 48.0, 0.08), uv_scale=8.0)
    link_obj("GM_SideLawns", bm_lawn, mat_grass)

    # 2. Central OPEN circular courtyard floor (diameter 34 m -> R=17.0 m, ref 2.46.01!)
    bm_pat = bmesh.new()
    uv_p = bm_pat.loops.layers.uv.verify()
    p_segs = 24
    p_r = 17.5
    p_verts = [
        bm_pat.verts.new((math.cos(i / p_segs * 2 * math.pi) * p_r, math.sin(i / p_segs * 2 * math.pi) * p_r, 0.24))
        for i in range(p_segs)
    ]
    f_pat = bm_pat.faces.new(p_verts)
    for loop in f_pat.loops:
        co = loop.vert.co
        loop[uv_p].uv = (0.5 + co.x / (2 * p_r), 0.5 + co.y / (2 * p_r))
    link_obj("GM_PatioStarFloor", bm_pat, mat_patio)

    # 3. Square DONUT pavilion (70 x 70 m outer bowed walls, 34 m open circular hole in middle!)
    HALF = 34.5
    H_TOP = 10.6
    H_BOT = 0.18
    BOW = 3.2  # Gentle outward bow on north (Constituyentes) & south facades (2.57.20!)
    N_SIDE = 6  # segments per edge -> 24 outer points matching 24 inner circle points 1:1!

    outer_pts: list[tuple[float, float]] = []
    # Trace CCW starting from (+HALF, +HALF) -> (-HALF, +HALF) [north/front +Y bowed]
    for i in range(N_SIDE):
        t = i / N_SIDE
        x = HALF * (1.0 - 2.0 * t)
        y = HALF + BOW * math.sin(t * math.pi)
        outer_pts.append((x, y))
    # West edge: (-HALF, +HALF) -> (-HALF, -HALF) [slightly bowed]
    for i in range(N_SIDE):
        t = i / N_SIDE
        x = -HALF - (BOW * 0.45) * math.sin(t * math.pi)
        y = HALF * (1.0 - 2.0 * t)
        outer_pts.append((x, y))
    # South edge (rear toward dome): (-HALF, -HALF) -> (+HALF, -HALF) [bowed]
    for i in range(N_SIDE):
        t = i / N_SIDE
        x = -HALF * (1.0 - 2.0 * t)
        y = -HALF - BOW * math.sin(t * math.pi)
        outer_pts.append((x, y))
    # East edge: (+HALF, -HALF) -> (+HALF, +HALF) [slightly bowed]
    for i in range(N_SIDE):
        t = i / N_SIDE
        x = HALF + (BOW * 0.45) * math.sin(t * math.pi)
        y = -HALF * (1.0 - 2.0 * t)
        outer_pts.append((x, y))

    # Align inner circle angles CCW starting at +45 deg so every quad connects smoothly with zero twist!
    R_IN = 17.0
    n_pts = len(outer_pts)  # 24
    inner_pts: list[tuple[float, float]] = []
    for i in range(n_pts):
        ang = (math.pi * 0.25) + (i / n_pts) * (math.pi * 2.0)
        inner_pts.append((math.cos(ang) * R_IN, math.sin(ang) * R_IN))

    # Curtain wall glass wrapping OUTER perimeter AND INNER circular courtyard wall!
    bm_cw = bmesh.new()
    u_acc = 0.0
    for i in range(n_pts):
        j = (i + 1) % n_pts
        ox0, oy0 = outer_pts[i]
        ox1, oy1 = outer_pts[j]
        seg = math.hypot(ox1 - ox0, oy1 - oy0)
        add_uv_quad(
            bm_cw,
            (ox0, oy0, H_BOT), (ox1, oy1, H_BOT), (ox1, oy1, H_TOP), (ox0, oy0, H_TOP),
            u_acc / 26.0, 0.0, (u_acc + seg) / 26.0, 1.0,
        )
        u_acc += seg
    # Recessed inner courtyard circular glass wall behind colonnade (R = 18.8 m)
    R_INNER_GLASS = 18.8
    for i in range(n_pts):
        j = (i + 1) % n_pts
        a0 = (math.pi * 0.25) + (i / n_pts) * (math.pi * 2.0)
        a1 = (math.pi * 0.25) + (j / n_pts) * (math.pi * 2.0)
        ix0, iy0 = math.cos(a0) * R_INNER_GLASS, math.sin(a0) * R_INNER_GLASS
        ix1, iy1 = math.cos(a1) * R_INNER_GLASS, math.sin(a1) * R_INNER_GLASS
        add_uv_quad(
            bm_cw,
            (ix1, iy1, H_BOT), (ix0, iy0, H_BOT), (ix0, iy0, H_TOP - 0.2), (ix1, iy1, H_TOP - 0.2),
            i / 6.0, 0.0, (i + 1) / 6.0, 1.0,
        )
    link_obj("GM_CurtainWall", bm_cw, mat_curtain)

    # Flat square DONUT roof deck with clean open circular center hole!
    bm_roof = bmesh.new()
    for i in range(n_pts):
        j = (i + 1) % n_pts
        ox0, oy0 = outer_pts[i]
        ox1, oy1 = outer_pts[j]
        ix0, iy0 = inner_pts[i]
        ix1, iy1 = inner_pts[j]
        # Top deck (world-planar UVs -> crisp straight concrete panel seams!)
        f_top = bm_roof.faces.new((
            bm_roof.verts.new((ox0, oy0, H_TOP + 0.65)),
            bm_roof.verts.new((ox1, oy1, H_TOP + 0.65)),
            bm_roof.verts.new((ix1, iy1, H_TOP + 0.65)),
            bm_roof.verts.new((ix0, iy0, H_TOP + 0.65)),
        ))
        uv_rf = bm_roof.loops.layers.uv.verify()
        for loop in f_top.loops:
            co = loop.vert.co
            loop[uv_rf].uv = (co.x / 20.0, co.y / 20.0)
        # Outer roof fascia edge band
        add_uv_quad(
            bm_roof,
            (ox0, oy0, H_TOP - 0.15), (ox1, oy1, H_TOP - 0.15),
            (ox1, oy1, H_TOP + 0.65), (ox0, oy0, H_TOP + 0.65),
            i / 4.0, 0.0, (i + 1) / 4.0, 0.3,
        )
        # Underside soffit over open courtyard colonnade
        add_uv_quad(
            bm_roof,
            (ix0, iy0, H_TOP - 0.15), (ix1, iy1, H_TOP - 0.15),
            (ox1, oy1, H_TOP - 0.15), (ox0, oy0, H_TOP - 0.15),
            0.0, 0.0, 1.0, 1.0,
        )
    link_obj("GM_DonutRoofDeck", bm_roof, mat_roof)

    # 4. Iconic curved pale-concrete TORUS / RING roof overhang framing the circular courtyard (ref 2.46.01, 2.57.20!)
    bm_ring = bmesh.new()
    r_maj = 18.6
    r_min = 2.25
    ring_u, ring_v = 24, 8
    ring_verts = []
    for iu in range(ring_u):
        th = (iu / ring_u) * 2.0 * math.pi
        row = []
        for iv in range(ring_v):
            ph = (iv / ring_v) * 2.0 * math.pi
            rr = r_maj + r_min * math.cos(ph)
            zz = (H_TOP + 1.45) + r_min * 0.68 * math.sin(ph)
            row.append(bm_ring.verts.new((math.cos(th) * rr, math.sin(th) * rr, zz)))
        ring_verts.append(row)
    for iu in range(ring_u):
        iun = (iu + 1) % ring_u
        for iv in range(ring_v):
            ivn = (iv + 1) % ring_v
            bm_ring.faces.new((
                ring_verts[iu][iv], ring_verts[iun][iv],
                ring_verts[iun][ivn], ring_verts[iu][ivn],
            ))
    link_obj("GM_CurvedRing", bm_ring, mat_ring, smooth=True)

    # 5. Four iconic crisp white triangular ribbed SAIL PANELS fanning symmetrically into all 4 square roof corners (ref 2.57.20!)
    bm_sails = bmesh.new()
    r_s0 = 20.2
    sail_z0 = H_TOP + 1.85
    sail_z1 = H_TOP + 0.78
    for k in range(4):
        base_ang = math.pi * 0.25 + k * math.pi * 0.5
        a0 = base_ang - 0.52
        a1 = base_ang + 0.52
        sx = 1.0 if math.cos(base_ang) > 0 else -1.0
        sy = 1.0 if math.sin(base_ang) > 0 else -1.0
        p_a = (math.cos(a0) * r_s0, math.sin(a0) * r_s0, sail_z0)
        p_m = (math.cos(base_ang) * r_s0, math.sin(base_ang) * r_s0, sail_z0 + 0.25)
        p_b = (math.cos(a1) * r_s0, math.sin(a1) * r_s0, sail_z0)
        tip = (sx * 31.8, sy * 31.8, sail_z1)
        uv_sl = bm_sails.loops.layers.uv.verify()
        for q0, q1 in ((p_a, p_m), (p_m, p_b)):
            ft = bm_sails.faces.new((bm_sails.verts.new(q0), bm_sails.verts.new(q1), bm_sails.verts.new(tip)))
            ft.loops[0][uv_sl].uv = (0.0, 0.0)
            ft.loops[1][uv_sl].uv = (1.0, 0.0)
            ft.loops[2][uv_sl].uv = (0.5, 1.0)
    link_obj("GM_CornerSails", bm_sails, mat_sail)

    # 6. Interior circular colonnade (sage-green steel columns around open patio, ref 2.46.01!)
    bm_cols = bmesh.new()
    for i in range(12):
        ang = (i / 12.0) * 2.0 * math.pi
        cx = math.cos(ang) * 16.5
        cy = math.sin(ang) * 16.5
        bmesh.ops.create_cone(
            bm_cols, cap_ends=True, segments=8, radius1=0.68, radius2=0.62, depth=H_TOP,
            matrix=Matrix.Translation((cx, cy, H_TOP * 0.5)),
        )
    link_obj("GM_PatioColonnade", bm_cols, mat_col_green, smooth=True)

    # 7. External structural dark-steel louver/mullion ribs around perimeter (ref 2.46.01, 2.57.20!)
    bm_steel = bmesh.new()
    for i in range(n_pts):
        ox, oy = outer_pts[i]
        ang = math.atan2(oy, ox)
        add_box(bm_steel, (ox * 1.012, oy * 1.012, H_TOP * 0.5), (0.52, 0.52, H_TOP + 0.6), rot_z=ang)
    # Front entrance canopy beam + columns (Constituyentes +Y -> glTF -Z)
    add_box(bm_steel, (0.0, 38.6, 5.2), (24.0, 4.6, 0.55))
    for px in (-10.5, -5.0, 5.0, 10.5):
        add_box(bm_steel, (px, 40.4, 2.65), (0.44, 0.44, 5.1))
    link_obj("GM_SteelFrame", bm_steel, mat_steel)

    # 8. Illuminated entrance signage facing Constituyentes (+Y -> glTF -Z)
    bm_sign = bmesh.new()
    add_uv_quad(
        bm_sign,
        (11.6, 41.02, 4.85), (-11.6, 41.02, 4.85), (-11.6, 41.02, 7.35), (11.6, 41.02, 7.35),
        0.0, 0.0, 1.0, 1.0,
    )
    link_obj("GM_SignFront", bm_sign, mat_sign)
    bm_sback = bmesh.new()
    add_box(bm_sback, (0.0, 40.76, 6.10), (23.6, 0.42, 2.7))
    link_obj("GM_SignBacking", bm_sback, mat_steel)

    # 9. Flanking white peaked tensile velaria canopies (west row of 3 + east sculpted pair, ref 2.57.20!)
    bm_vel = bmesh.new()
    bm_vmast = bmesh.new()
    vel_specs = [
        (-39.2, 13.5, 4.2, 6.2),
        (-39.2, 0.0, 4.2, 6.2),
        (-39.2, -13.5, 4.2, 6.2),
        (39.4, 8.0, 4.8, 7.2),
        (39.4, -7.5, 4.8, 7.2),
    ]
    for vx, vy, rx, ry in vel_specs:
        peak = bm_vel.verts.new((vx, vy, 5.65))
        cs = [
            bm_vel.verts.new((vx - rx, vy - ry, 3.25)),
            bm_vel.verts.new((vx + rx, vy - ry, 3.25)),
            bm_vel.verts.new((vx + rx, vy + ry, 3.25)),
            bm_vel.verts.new((vx - rx, vy + ry, 3.25)),
        ]
        for i in range(4):
            bm_vel.faces.new((cs[i], cs[(i + 1) % 4], peak))
        for ox, oy in [(-rx + 0.2, -ry + 0.2), (rx - 0.2, -ry + 0.2), (rx - 0.2, ry - 0.2), (-rx + 0.2, ry - 0.2)]:
            bmesh.ops.create_cone(
                bm_vmast, cap_ends=True, segments=6, radius1=0.13, radius2=0.10, depth=3.25,
                matrix=Matrix.Translation((vx + ox, vy + oy, 1.78)),
            )
    link_obj("GM_SideVelarias", bm_vel, mat_velaria)
    link_obj("GM_VelariaMasts", bm_vmast, mat_steel)

    # 10. Tall HOLLOW HOT-PINK / MAGENTA ARCHWAY PORTAL (ref 3.03.24!)
    # Open walkthrough frame facing corridor toward standalone Péndulo dome (-Y -> glTF +Z)
    bm_pink = bmesh.new()
    pcx, pcy = -23.0, -37.2
    p_rot = 0.14
    # Left pier, right pier, deep lintel header (genuinely hollow interior opening!)
    def add_portal_part(lx: float, ly: float, lz: float, sx: float, sy: float, sz: float):
        mat = (
            Matrix.Translation((pcx, pcy, 0.0))
            @ Matrix.Rotation(p_rot, 4, "Z")
            @ Matrix.Translation((lx, ly, lz))
            @ Matrix.Diagonal((sx, sy, sz, 1.0))
        )
        bmesh.ops.create_cube(bm_pink, size=1.0, matrix=mat)

    add_portal_part(-4.1, 0.0, 5.1, 2.2, 4.4, 10.6)   # Left pink pier (grounded -0.2..10.4)
    add_portal_part(4.1, 0.0, 5.1, 2.2, 4.4, 10.6)    # Right pink pier
    add_portal_part(0.0, 0.0, 8.75, 10.4, 4.4, 3.3)   # Deep hollow overhead soffit beam (opening height = 7.1 m!)
    link_obj("GM_PinkPortalArch", bm_pink, mat_magenta)

    # Colorful low mural wall + green railing flanking the pink portal (ref 3.03.24!)
    bm_mu = bmesh.new()
    add_uv_quad(
        bm_mu,
        (-36.5, -40.2, 0.16), (-26.5, -40.2, 0.16), (-26.5, -40.2, 2.95), (-36.5, -40.2, 2.95),
        0.0, 0.0, 1.0, 1.0,
    )
    add_uv_quad(
        bm_mu,
        (-19.5, -40.2, 0.16), (-9.0, -40.2, 0.16), (-9.0, -40.2, 2.95), (-19.5, -40.2, 2.95),
        0.0, 0.0, 1.0, 1.0,
    )
    link_obj("GM_PortalMuralWall", bm_mu, mat_mural)

    bm_fn = bmesh.new()
    add_box(bm_fn, (-31.5, -39.9, 3.65), (10.0, 0.12, 0.12))
    for fx in range(-36, -25, 2):
        add_box(bm_fn, (float(fx), -39.9, 3.30), (0.09, 0.09, 0.85))
    link_obj("GM_GreenRailing", bm_fn, mat_fence)

    # 11. Sleek cylindrical plaza bollard lamps around front & rear walkways (`Mat_GmLampGlow`)
    bm_lp = bmesh.new()
    bm_lg = bmesh.new()
    for lx, ly in [(-18.0, 40.5), (-7.0, 40.5), (7.0, 40.5), (18.0, 40.5), (-16.0, -39.8), (-4.0, -39.8), (12.0, -39.8)]:
        bmesh.ops.create_cone(
            bm_lp, cap_ends=True, segments=8, radius1=0.19, radius2=0.17, depth=3.5,
            matrix=Matrix.Translation((lx, ly, 1.9)),
        )
        bmesh.ops.create_cone(
            bm_lg, cap_ends=True, segments=8, radius1=0.22, radius2=0.22, depth=1.1,
            matrix=Matrix.Translation((lx, ly, 4.15)),
        )
    link_obj("GM_LampPoles", bm_lp, mat_steel)
    link_obj("GM_LampGlobes", bm_lg, mat_lamp)

    # Stats
    depsgraph = bpy.context.evaluated_depsgraph_get()
    total_tris = 0
    xs, ys, zs = [], [], []
    for obj in scene.objects:
        if obj.type != "MESH":
            continue
        ev = obj.evaluated_get(depsgraph)
        me = ev.to_mesh()
        me.calc_loop_triangles()
        total_tris += len(me.loop_triangles)
        for v in me.vertices:
            wco = obj.matrix_world @ v.co
            xs.append(wco.x); ys.append(wco.y); zs.append(wco.z)
        ev.to_mesh_clear()

    print(f"[GM_V2] Total triangles: {total_tris}")
    print(f"[GM_V2] glTF Y-up bbox (-Z front): X={min(xs):.2f}..{max(xs):.2f}  Y={min(zs):.2f}..{max(zs):.2f}  Z={-max(ys):.2f}..{-min(ys):.2f}")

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
    print(f"[GM_V2] Exported {OUT_GLB} ({OUT_GLB.stat().st_size:,} bytes)")

    # -----------------------------------------------------------------------
    # 3 Preview PNGs (front-3/4, aerial donut, pink portal close-up)
    # -----------------------------------------------------------------------
    PREVIEW_DIR.mkdir(parents=True, exist_ok=True)
    world = bpy.data.worlds.new("DuskWorld")
    scene.world = world
    world.use_nodes = True
    wnt = world.node_tree
    wnt.nodes.clear()
    wout = wnt.nodes.new("ShaderNodeOutputWorld")
    bg = wnt.nodes.new("ShaderNodeBackground")
    bg.inputs["Strength"].default_value = 1.1
    tc = wnt.nodes.new("ShaderNodeTexCoord")
    sep = wnt.nodes.new("ShaderNodeSeparateXYZ")
    ramp = wnt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = 0.0
    ramp.color_ramp.elements[0].color = (0.98, 0.58, 0.34, 1.0)
    mid = ramp.color_ramp.elements.new(0.22)
    mid.color = (0.56, 0.28, 0.48, 1.0)
    ramp.color_ramp.elements[1].position = 0.60
    ramp.color_ramp.elements[1].color = (0.14, 0.11, 0.28, 1.0)
    wnt.links.new(tc.outputs["Generated"], sep.inputs["Vector"])
    wnt.links.new(sep.outputs["Z"], ramp.inputs["Fac"])
    wnt.links.new(ramp.outputs["Color"], bg.inputs["Color"])
    wnt.links.new(bg.outputs["Background"], wout.inputs["Surface"])

    def add_sun(name: str, rot: tuple[float, float, float], color: tuple[float, float, float], energy: float):
        ld = bpy.data.lights.new(name, type="SUN")
        ld.color = color
        ld.energy = energy
        lo = bpy.data.objects.new(name, ld)
        lo.rotation_euler = rot
        bpy.context.collection.objects.link(lo)

    add_sun("Sun_Main", (math.radians(52), 0.0, math.radians(142)), (1.0, 0.72, 0.48), 3.4)
    add_sun("Sun_Fill", (math.radians(48), 0.0, math.radians(-38)), (0.55, 0.52, 0.88), 1.1)

    cam_data = bpy.data.cameras.new("Cam")
    cam_obj = bpy.data.objects.new("Cam", cam_data)
    bpy.context.collection.objects.link(cam_obj)
    scene.camera = cam_obj
    scene.render.engine = "BLENDER_EEVEE_NEXT"
    scene.render.resolution_x = 960
    scene.render.resolution_y = 540
    scene.render.image_settings.file_format = "PNG"
    scene.eevee.taa_render_samples = 16

    def render(fname: str, pos: tuple[float, float, float], target: tuple[float, float, float], lens: float = 28.0):
        cam_data.lens = lens
        cam_obj.location = Vector(pos)
        cam_obj.rotation_euler = (Vector(target) - Vector(pos)).to_track_quat("-Z", "Y").to_euler()
        out = PREVIEW_DIR / fname
        scene.render.filepath = str(out)
        bpy.ops.render.render(write_still=True)
        print(f"[PREVIEW] Saved {out} ({out.stat().st_size:,} bytes)")

    render("gm_v2_front34.png", (58.0, 82.0, 26.0), (0.0, 6.0, 4.0), lens=28.0)
    render("gm_v2_aerial_donut.png", (42.0, 64.0, 78.0), (0.0, 0.0, 4.0), lens=26.0)
    render("gm_v2_pink_portal.png", (-34.0, -64.0, 9.5), (-22.0, -34.0, 4.5), lens=30.0)


def main() -> None:
    with tempfile.TemporaryDirectory(prefix="q3d_gm_v2_") as td:
        build_gomez_morin(Path(td))


if __name__ == "__main__":
    main()
