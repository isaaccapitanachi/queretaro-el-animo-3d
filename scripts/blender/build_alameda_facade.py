"""
Blender 4.5 LTS headless generator for the hero Alameda Hidalgo main entrance facade
(public/models/alameda_facade.glb) matching Querétaro en 3D's PS1 soft-nostalgia aesthetic
(ESTETICA.md Etapa 7) and real Street View references (refs/Refs_Alameda-GomezMorin/).

Coordinate convention (export_yup=True):
  Blender +X -> glTF +X (right)
  Blender +Y -> glTF -Z (front, facing Av. Constituyentes / avenue)
  Blender +Z -> glTF +Y (up)
  Ground plane: Z = 0.0 (masonry extends down to Z = -0.80 m skirt)
"""

import math
import os
import sys
import numpy as np
import bpy
import bmesh
from mathutils import Vector, Matrix

REPO_ROOT = "/Users/user/Documents/Queretaro en 3D"
OUT_GLB = os.path.join(REPO_ROOT, "public/models/alameda_facade.glb")
PREVIEW_DIR = "/Users/user/.gemini/antigravity/brain/85816f28-48ac-42e8-941b-d4d811cb5a52"


# ---------------------------------------------------------------------------
# Procedural PS1 pixel textures via numpy (zero external deps, crisp Nearest)
# ---------------------------------------------------------------------------

def _make_image(name: str, rgba: np.ndarray) -> bpy.types.Image:
    h, w, _ = rgba.shape
    img = bpy.data.images.new(name, width=w, height=h, alpha=True)
    # Blender expects flat bottom-to-top float32 RGBA in [0, 1]
    img.pixels.foreach_set(np.flipud(rgba).astype(np.float32).ravel())
    img.pack()
    return img


def make_cantera_rosa_tex(seed: int = 42, pale: bool = False) -> bpy.types.Image:
    w, h = 64, 64
    rng = np.random.default_rng(seed)
    # Bright off-white/cream pale cantera matching alameda_04.png central arch & trim
    base = np.array([0.92, 0.88, 0.81] if pale else [0.82, 0.56, 0.45], dtype=np.float32)
    img = np.ones((h, w, 4), dtype=np.float32)
    img[:, :, :3] = base

    rows = 4
    rh = h // rows
    bw = 32
    for r in range(rows):
        y0, y1 = r * rh, (r + 1) * rh
        off = (r % 2) * (bw // 2)
        for c in range(-1, w // bw + 2):
            x0 = max(0, c * bw + off)
            x1 = min(w, (c + 1) * bw + off)
            if x1 <= x0:
                continue
            tone = rng.uniform(-0.05, 0.045) if pale else rng.uniform(-0.07, 0.06)
            warm = rng.uniform(-0.018, 0.022)
            img[y0:y1, x0:x1, 0] = np.clip(base[0] + tone + warm, 0.30, 0.98)
            img[y0:y1, x0:x1, 1] = np.clip(base[1] + tone * 0.9, 0.25, 0.96)
            img[y0:y1, x0:x1, 2] = np.clip(base[2] + tone * 0.85 - warm * 0.3, 0.20, 0.92)
            if y0 + 1 < y1:
                img[y0 + 1:min(y0 + 2, y1), x0:x1, :3] *= 1.06
            if x0 > 0:
                img[y0:y1, x0:min(x0 + 1, x1), :3] *= 0.78 if pale else 0.68
        img[y1 - 1:y1, :, :3] *= 0.76 if pale else 0.66

    noise = rng.normal(0.0, 0.032 if pale else 0.04, (h, w, 1)).astype(np.float32)
    speck = (rng.random((h, w)) > 0.93).astype(np.float32)[:, :, None] * (-0.10 if pale else -0.14)
    img[:, :, :3] = np.clip(img[:, :, :3] + noise + speck, 0.14, 0.98)

    yy = np.linspace(0.0, 1.0, h, dtype=np.float32)[:, None, None]
    grime = np.clip((yy - 0.74) / 0.26, 0.0, 1.0) * (0.18 if pale else 0.24)
    drip = np.clip((0.12 - yy) / 0.12, 0.0, 1.0) * 0.08
    img[:, :, :3] = np.clip(img[:, :, :3] * (1.0 - grime - drip), 0.12, 0.98)
    return _make_image("Tex_CanteraPale" if pale else "Tex_CanteraRosa", img)


def make_terracotta_wing_tex(seed: int = 123) -> bpy.types.Image:
    """Vibrant Querétaro orange/terracotta lime-stucco matching alameda_04.png & alameda_06.png."""
    w, h = 64, 64
    rng = np.random.default_rng(seed)
    base = np.array([0.86, 0.34, 0.14], dtype=np.float32)
    img = np.ones((h, w, 4), dtype=np.float32)
    img[:, :, :3] = base
    noise = rng.normal(0.0, 0.038, (h, w, 1)).astype(np.float32)
    img[:, :, :3] = np.clip(img[:, :, :3] + noise, 0.12, 0.98)
    yy = np.linspace(0.0, 1.0, h, dtype=np.float32)[:, None, None]
    grime = np.clip((yy - 0.76) / 0.24, 0.0, 1.0) * 0.24
    img[:, :, :3] = np.clip(img[:, :, :3] * (1.0 - grime), 0.10, 0.98)
    return _make_image("Tex_TerracottaOrange", img)


def make_wrought_iron_tex() -> bpy.types.Image:
    w, h = 32, 32
    rng = np.random.default_rng(77)
    img = np.ones((h, w, 4), dtype=np.float32)
    img[:, :, :3] = np.array([0.11, 0.12, 0.13], dtype=np.float32)
    rust = (rng.random((h, w)) > 0.90).astype(np.float32)
    img[:, :, 0] += rust * 0.08
    img[:, :, 1] += rust * 0.03
    return _make_image("Tex_WroughtIron", img)


# Tiny 5x7 crisp retro pixel font for "ALAMEDA HIDALGO" colonial bronze plaque
FONT_5X7 = {
    'A': ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
    'B': ["11110", "10001", "10001", "11110", "10001", "10001", "11110"],
    'C': ["01111", "10000", "10000", "10000", "10000", "10000", "01111"],
    'D': ["11110", "10001", "10001", "10001", "10001", "10001", "11110"],
    'E': ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
    'G': ["01111", "10000", "10000", "10111", "10001", "10001", "01110"],
    'H': ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
    'I': ["11111", "00100", "00100", "00100", "00100", "00100", "11111"],
    'L': ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
    'M': ["10001", "11011", "10101", "10101", "10001", "10001", "10001"],
    'O': ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
    'Q': ["01110", "10001", "10001", "10001", "10101", "10010", "01101"],
    'R': ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
    'S': ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
    'T': ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
    'U': ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
    ' ': ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
}


def _draw_text(img: np.ndarray, text: str, x0: int, y0: int, scale: int, color):
    x = x0
    for ch in text:
        glyph = FONT_5X7.get(ch, FONT_5X7[' '])
        for ry, row in enumerate(glyph):
            for rx, bit in enumerate(row):
                if bit == '1':
                    py = y0 + ry * scale
                    px = x + rx * scale
                    img[py:py + scale, px:px + scale, :3] = color
        x += 6 * scale


def make_plaque_tex() -> bpy.types.Image:
    w, h = 256, 64
    img = np.ones((h, w, 4), dtype=np.float32)
    # Dark oxidized colonial bronze / wrought plate with crisp gold frame & letters (clean PS1 PNG)
    img[:, :, :3] = np.array([0.15, 0.11, 0.08], dtype=np.float32)
    gold = np.array([0.92, 0.78, 0.44], dtype=np.float32)
    img[3:6, 4:w - 4, :3] = gold
    img[h - 6:h - 3, 4:w - 4, :3] = gold
    img[3:h - 3, 4:7, :3] = gold
    img[3:h - 3, w - 7:w - 4, :3] = gold
    img[8:9, 9:w - 9, :3] = gold * 0.72
    img[h - 9:h - 8, 9:w - 9, :3] = gold * 0.72
    _draw_text(img, "ALAMEDA HIDALGO", 38, 16, 2, gold)
    _draw_text(img, "QUERETARO", 101, 40, 1, gold * 0.85)
    return _make_image("Tex_AlamedaPlaque", img)


def make_banner_tex() -> bpy.types.Image:
    w, h = 64, 128
    img = np.ones((h, w, 4), dtype=np.float32)
    # Classic burgundy-terracotta Querétaro civic banner with gold crest band
    img[:, :, :3] = np.array([0.54, 0.13, 0.15], dtype=np.float32)
    gold = np.array([0.91, 0.76, 0.38], dtype=np.float32)
    img[:, 3:6, :3] = gold
    img[:, w - 6:w - 3, :3] = gold
    img[12:16, 10:w - 10, :3] = gold
    cy, cx = 56, 32
    yy, xx = np.ogrid[:h, :w]
    diamond = (np.abs(yy - cy) / 20.0 + np.abs(xx - cx) / 14.0)
    ring = (diamond > 0.78) & (diamond < 1.05)
    img[ring, :3] = gold
    inner = diamond <= 0.58
    img[inner, :3] = np.array([0.82, 0.62, 0.28], dtype=np.float32)
    img[98:102, 12:w - 12, :3] = gold
    return _make_image("Tex_AlamedaBanner", img)


# ---------------------------------------------------------------------------
# Material helpers (Closest interpolation -> glTF NearestFilter)
# ---------------------------------------------------------------------------

def make_tex_mat(name: str, image: bpy.types.Image, roughness=0.86, metallic=0.0,
                 emission_strength=0.0, emission_color=None) -> bpy.types.Material:
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = image
    tex.interpolation = "Closest"
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    if emission_strength > 0.0:
        if emission_color is not None:
            bsdf.inputs["Emission Color"].default_value = (*emission_color, 1.0)
        else:
            nt.links.new(tex.outputs["Color"], bsdf.inputs["Emission Color"])
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return mat


def make_solid_mat(name: str, color, roughness=0.7, metallic=0.0,
                   emission_strength=0.0, emission_color=None) -> bpy.types.Material:
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (*color, 1.0)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if emission_strength > 0.0:
        ec = emission_color if emission_color is not None else color
        bsdf.inputs["Emission Color"].default_value = (*ec, 1.0)
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


# ---------------------------------------------------------------------------
# Low-poly mesh builder helpers (box-projected world-scale UVs for PS1 look!)
# ---------------------------------------------------------------------------

def assign_box_uv(bm: bmesh.types.BMesh, uv_scale: float = 0.25):
    uv_layer = bm.loops.layers.uv.verify()
    for f in bm.faces:
        n = f.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for loop in f.loops:
            co = loop.vert.co
            if az >= ax and az >= ay:
                loop[uv_layer].uv = (co.x * uv_scale, co.y * uv_scale)
            elif ax >= ay:
                loop[uv_layer].uv = (co.y * uv_scale, co.z * uv_scale)
            else:
                loop[uv_layer].uv = (co.x * uv_scale, co.z * uv_scale)


def finalize_bm(name: str, bm: bmesh.types.BMesh, mat: bpy.types.Material,
                uv_scale: float = 0.28, auto_uv: bool = True) -> bpy.types.Object:
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if auto_uv:
        assign_box_uv(bm, uv_scale)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.data.materials.append(mat)
    bpy.context.collection.objects.link(obj)
    return obj


def add_box(bm: bmesh.types.BMesh, cx, cy, cz, sx, sy, sz, rot_z: float = 0.0):
    m = Matrix.Translation((cx, cy, cz)) @ Matrix.Rotation(rot_z, 4, 'Z') @ Matrix.Diagonal((sx, sy, sz, 1.0))
    bmesh.ops.create_cube(bm, size=1.0, matrix=m)


def add_cyl(bm: bmesh.types.BMesh, cx, cy, cz, r_bot, r_top, height, segs=8, rot_mat=None):
    m = Matrix.Translation((cx, cy, cz))
    if rot_mat is not None:
        m = m @ rot_mat
    bmesh.ops.create_cone(
        bm,
        cap_ends=True,
        cap_tris=False,
        segments=segs,
        radius1=r_bot,
        radius2=r_top,
        depth=height,
        matrix=m,
    )


def add_uv_quad(name: str, p0, p1, p2, p3, mat: bpy.types.Material) -> bpy.types.Object:
    """Single quad with exact 0..1 UVs (p0=BL, p1=BR, p2=TR, p3=TL facing outward)."""
    bm = bmesh.new()
    verts = [bm.verts.new(p) for p in (p0, p1, p2, p3)]
    f = bm.faces.new(verts)
    uv_layer = bm.loops.layers.uv.verify()
    for loop, uv in zip(f.loops, [(0, 0), (1, 0), (1, 1), (0, 1)]):
        loop[uv_layer].uv = uv
    return finalize_bm(name, bm, mat, auto_uv=False)


def add_arch_voussoirs(bm: bmesh.types.BMesh, cx, cy, z_spring, inner_r, outer_r, depth, segs=10):
    """Low-poly semicircular stone arch spanning from x = cx - r to cx + r."""
    half_d = depth * 0.5
    for i in range(segs):
        a0 = math.pi * (i / segs)
        a1 = math.pi * ((i + 1) / segs)
        ri0 = Vector((cx + math.cos(a0) * inner_r, cy - half_d, z_spring + math.sin(a0) * inner_r))
        ri1 = Vector((cx + math.cos(a1) * inner_r, cy - half_d, z_spring + math.sin(a1) * inner_r))
        ro1 = Vector((cx + math.cos(a1) * outer_r, cy - half_d, z_spring + math.sin(a1) * outer_r))
        ro0 = Vector((cx + math.cos(a0) * outer_r, cy - half_d, z_spring + math.sin(a0) * outer_r))
        off = Vector((0, depth, 0))
        vs = [bm.verts.new(v) for v in (ri0, ri1, ro1, ro0, ri0 + off, ri1 + off, ro1 + off, ro0 + off)]
        for idx in [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (3, 7, 6, 2), (0, 4, 7, 3), (1, 2, 6, 5)]:
            bm.faces.new([vs[k] for k in idx])


def add_copon_urn(bm: bmesh.types.BMesh, cx, cy, z_base, scale=1.0):
    """Iconic low-poly Querétaro carved cantera urn finial (copón) atop piers."""
    add_box(bm, cx, cy, z_base + 0.12 * scale, 0.56 * scale, 0.56 * scale, 0.24 * scale)
    add_cyl(bm, cx, cy, z_base + 0.36 * scale, 0.18 * scale, 0.12 * scale, 0.24 * scale, segs=6)
    add_cyl(bm, cx, cy, z_base + 0.64 * scale, 0.14 * scale, 0.36 * scale, 0.32 * scale, segs=6)
    add_cyl(bm, cx, cy, z_base + 0.90 * scale, 0.36 * scale, 0.20 * scale, 0.22 * scale, segs=6)
    add_cyl(bm, cx, cy, z_base + 1.09 * scale, 0.18 * scale, 0.04 * scale, 0.20 * scale, segs=4)


def add_baroque_white_scroll(bm: bmesh.types.BMesh, x_inner, x_outer, z_high, z_low, y=0.0,
                             depth=1.26, segs=6, bm_fill=None, z_base=None):
    """Crisp white sweeping S-scroll volute with solid terracotta spandrel fill (matching alameda_04.png!)."""
    half_d = depth * 0.5
    thick = 0.28
    pts = []
    for i in range(segs + 1):
        t = i / segs
        x = x_inner + (x_outer - x_inner) * t
        z = z_low + (z_high - z_low) * (0.5 + 0.5 * math.cos(t * math.pi)) + math.sin(t * math.pi) * 0.24
        pts.append((x, z))
    for i in range(segs):
        x0, z0 = pts[i]
        x1, z1 = pts[i + 1]
        dx, dz = x1 - x0, z1 - z0
        ln = math.hypot(dx, dz) or 1.0
        # Pad slightly along segment direction so miter joints close cleanly with zero V-notch
        tx, tz = dx / ln * 0.04, dz / ln * 0.04
        nx, nz = -dz / ln * thick, dx / ln * thick
        if nz < 0:
            nx, nz = -nx, -nz
        a0 = Vector((x0 - tx, y - half_d, z0 - tz))
        a1 = Vector((x1 + tx, y - half_d, z1 + tz))
        b1 = Vector((x1 + tx + nx, y - half_d, z1 + tz + nz))
        b0 = Vector((x0 - tx + nx, y - half_d, z0 - tz + nz))
        off = Vector((0, depth, 0))
        vs = [bm.verts.new(v) for v in (a0, a1, b1, b0, a0 + off, a1 + off, b1 + off, b0 + off)]
        for idx in [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (3, 7, 6, 2), (0, 4, 7, 3), (1, 2, 6, 5)]:
            bm.faces.new([vs[k] for k in idx])

        # Solid spandrel fill directly beneath the white curve (eliminates open flying-buttress gap!)
        if bm_fill is not None and z_base is not None:
            fd = depth * 0.88
            fh = fd * 0.5
            fa0 = Vector((x0, y - fh, z_base))
            fa1 = Vector((x1, y - fh, z_base))
            fb1 = Vector((x1, y - fh, z1 + 0.06))
            fb0 = Vector((x0, y - fh, z0 + 0.06))
            foff = Vector((0, fd, 0))
            fvs = [bm_fill.verts.new(v) for v in (fa0, fa1, fb1, fb0, fa0 + foff, fa1 + foff, fb1 + foff, fb0 + foff)]
            for idx in [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (3, 7, 6, 2), (0, 4, 7, 3), (1, 2, 6, 5)]:
                bm_fill.faces.new([fvs[k] for k in idx])

    # Bold white circular spiral curl boss at the lower outer shoulder (classic Alameda silhouette!)
    add_cyl(
        bm,
        x_outer,
        y,
        z_low + 0.28,
        0.48,
        0.48,
        depth + 0.14,
        segs=8,
        rot_mat=Matrix.Rotation(math.pi * 0.5, 4, 'X'),
    )


def add_colonial_pier(bm_pink, bm_pale, cx, cy, width, depth, top_z, skirt_z=-0.80):
    """Chunky Querétaro cantera-rosa colonial pilaster with plinth, shaft, recessed cap & stepped cornice."""
    # Buried plinth base
    h_plinth = 1.05 - skirt_z
    add_box(bm_pink, cx, cy, skirt_z + h_plinth * 0.5, width * 1.12, depth * 1.12, h_plinth)
    add_box(bm_pale, cx, cy, 1.10, width * 1.18, depth * 1.18, 0.16)
    # Main ashlar shaft
    h_shaft = top_z - 1.18
    add_box(bm_pink, cx, cy, 1.18 + h_shaft * 0.5, width, depth, h_shaft)
    # Subtle relief molding bands on front & back faces
    for side_y in (-1, 1):
        add_box(bm_pale, cx, cy + side_y * (depth * 0.5 + 0.045), 1.18 + h_shaft * 0.5,
                width * 0.68, 0.09, h_shaft * 0.72)
    # Stepped classical capital cornice
    add_box(bm_pale, cx, cy, top_z + 0.12, width * 1.16, depth * 1.16, 0.22)
    add_box(bm_pale, cx, cy, top_z + 0.34, width * 1.28, depth * 1.28, 0.22)


def add_fence_bay(bm_pink, bm_pale, bm_iron, x0, x1, y=0.0):
    """Authentic Alameda Hidalgo perimeter murete + coping + wrought-iron picket reja."""
    length = x1 - x0
    cx = (x0 + x1) * 0.5
    # Low cantera-rosa parapet wall (murete) extending down to Z = -0.80m
    h_wall = 0.90 - (-0.80)
    add_box(bm_pink, cx, y, -0.80 + h_wall * 0.5, length, 0.56, h_wall)
    # Pale stone coping cap
    add_box(bm_pale, cx, y, 0.96, length + 0.04, 0.68, 0.14)
    # Horizontal iron rails (bottom, ornamental mid-band, top)
    for rz in (1.16, 2.28, 2.74):
        add_box(bm_iron, cx, y, rz, length, 0.09, 0.08)
    # Vertical iron pickets with chunky diamond spearheads
    picket_count = max(4, int(round(length / 0.46)))
    for i in range(1, picket_count):
        px = x0 + (i / picket_count) * length
        add_box(bm_iron, px, y, 1.92, 0.055, 0.055, 1.72)
        add_cyl(bm_iron, px, y, 2.86, 0.065, 0.015, 0.20, segs=4)
        if i % 2 == 0:
            add_box(bm_iron, px, y, 2.51, 0.18, 0.06, 0.18)


def add_iron_gate_leaf(bm_iron, bm_brass, hinge_x, hinge_y, side: int, width=2.75,
                       open_angle_deg=32.0, height=3.85):
    """Wrought-iron gate leaf hinged at (hinge_x, hinge_y), swung inward into Alameda (-Y)."""
    # Open inward into -Y: left leaf (-1) swings toward -Y (+rot), right leaf (+1) swings toward -Y (-rot)
    ang = math.radians(open_angle_deg) * (1 if side == -1 else -1)
    cos_a = math.cos(ang)
    sin_a = math.sin(ang)

    def place(local_x, local_y, local_z, sx, sy, sz, is_brass=False, cone=False):
        wx = hinge_x + local_x * cos_a - local_y * sin_a
        wy = hinge_y + local_x * sin_a + local_y * cos_a
        target = bm_brass if is_brass else bm_iron
        if cone:
            add_cyl(target, wx, wy, local_z, sx * 0.5, 0.015, sz, segs=4)
        else:
            add_box(target, wx, wy, local_z, sx, sy, sz, rot_z=ang)

    dir_s = -side  # points from hinge toward center meeting edge
    # Outer vertical stiles & horizontal rails
    for lx in (dir_s * 0.07, dir_s * (width - 0.07)):
        place(lx, 0.0, height * 0.5 + 0.10, 0.11, 0.11, height)
    for rz in (0.28, 1.15, 2.45, height - 0.10):
        place(dir_s * width * 0.5, 0.0, rz, width, 0.09, 0.10)
    # Pickets rising into arched crest
    n_p = 8
    for i in range(1, n_p):
        t = i / n_p
        lx = dir_s * (t * width)
        arch_lift = math.sin(t * math.pi * 0.5) * 0.85 if i > 0 else 0.0
        ph = height + arch_lift
        place(lx, 0.0, ph * 0.5 + 0.10, 0.055, 0.055, ph)
        place(lx, 0.0, ph + 0.22, 0.12, 0.12, 0.24, cone=True)
    # Brass finial / handle boss near meeting edge
    place(dir_s * (width - 0.28), 0.09, 1.25, 0.14, 0.10, 0.20, is_brass=True)


def add_colonial_lamp(bm_iron, bm_lamp, cx, cy, skirt_z=-0.45):
    """Historic Alameda wrought-iron lamp post with warm amber glowing lantern."""
    h_base = 0.85 - skirt_z
    add_cyl(bm_iron, cx, cy, skirt_z + h_base * 0.5, 0.28, 0.20, h_base, segs=6)
    add_cyl(bm_iron, cx, cy, 2.55, 0.11, 0.075, 3.45, segs=6)
    add_cyl(bm_iron, cx, cy, 4.22, 0.16, 0.11, 0.14, segs=6)
    # Glowing lantern globe (separate material for sunset/night emissive boost in Three.js)
    add_cyl(bm_lamp, cx, cy, 4.56, 0.18, 0.28, 0.52, segs=8)
    # Iron cap roof & tiny spire
    add_cyl(bm_iron, cx, cy, 4.92, 0.34, 0.06, 0.24, segs=6)
    add_cyl(bm_iron, cx, cy, 5.14, 0.04, 0.015, 0.22, segs=4)


# ---------------------------------------------------------------------------
# Build full hero model
# ---------------------------------------------------------------------------

def build_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)

    tex_pink = make_cantera_rosa_tex(seed=42, pale=False)
    tex_pale = make_cantera_rosa_tex(seed=89, pale=True)
    tex_orange = make_terracotta_wing_tex(seed=123)
    tex_iron = make_wrought_iron_tex()
    tex_plaque = make_plaque_tex()
    tex_banner = make_banner_tex()

    mat_pink = make_tex_mat("Mat_CanteraRosa", tex_pink, roughness=0.88)
    mat_pale = make_tex_mat("Mat_CanteraPale", tex_pale, roughness=0.82)
    mat_orange = make_tex_mat("Mat_TerracottaOrange", tex_orange, roughness=0.86)
    mat_iron = make_tex_mat("Mat_WroughtIron", tex_iron, roughness=0.46, metallic=0.72)
    mat_brass = make_solid_mat("Mat_ColonialBrass", (0.76, 0.60, 0.28), roughness=0.36, metallic=0.82)
    mat_lamp = make_solid_mat(
        "Mat_AlamedaLamp",
        (1.0, 0.88, 0.58),
        roughness=0.22,
        emission_strength=3.6,
        emission_color=(1.0, 0.72, 0.28),
    )
    mat_plaque = make_tex_mat("Mat_AlamedaPlaque", tex_plaque, roughness=0.48, metallic=0.38,
                              emission_strength=0.25)
    mat_banner = make_tex_mat("Mat_AlamedaBanner", tex_banner, roughness=0.86)

    bm_pink = bmesh.new()
    bm_pale = bmesh.new()
    bm_orange = bmesh.new()
    bm_iron = bmesh.new()
    bm_brass = bmesh.new()
    bm_lamp = bmesh.new()

    # 1. Monumental Central Triumphal Arch Portal in BRIGHT PALE CREAM CANTERA (pops against orange wings!)
    for sx in (-1, 1):
        add_colonial_pier(bm_pale, bm_pale, sx * 3.78, 0.0, 1.56, 1.78, top_z=6.20, skirt_z=-0.80)
        # Flanking pedestrian portal piers at x = ±8.25m in bright terracotta-orange with pale stone trims
        add_colonial_pier(bm_orange, bm_pale, sx * 8.25, 0.0, 1.18, 1.32, top_z=4.55, skirt_z=-0.80)
        add_copon_urn(bm_pale, sx * 8.25, 0.0, 4.98, scale=1.05)

        # Outer corner fence pilasters matching real street photo (1.41.01 p.m..png & alameda_04.png)
        add_colonial_pier(bm_orange, bm_pale, sx * 13.05, 0.0, 1.06, 1.16, top_z=3.05, skirt_z=-0.80)
        add_copon_urn(bm_pale, sx * 13.05, 0.0, 3.48, scale=0.82)

        # Bright ORANGE/TERRACOTTA flanking wing walls spanning x = ±4.56..±7.66 (exact from alameda_04.png & alameda_06.png!)
        add_box(bm_orange, sx * 6.08, 0.0, 4.25, 3.25, 1.16, 1.25)
        add_box(bm_pale, sx * 6.08, 0.0, 4.96, 3.45, 1.36, 0.24)
        # White-framed rectangular accent inset beside the orange side wing (alameda_04.png right!)
        add_box(bm_pale, sx * 8.25, 0.70, 2.75, 0.72, 0.08, 0.92)
        add_box(bm_orange, sx * 8.25, 0.73, 2.75, 0.50, 0.06, 0.68)

        # Iconic sweeping WHITE Baroque curved scrollwork volute with solid orange spandrel fill!
        add_baroque_white_scroll(
            bm_pale, sx * 4.55, sx * 7.82, z_high=6.30, z_low=4.95, y=0.0,
            depth=1.28, segs=5, bm_fill=bm_orange, z_base=4.92
        )

        # Side arched voussoirs in crisp white/cream seated flush against pier imposts
        add_arch_voussoirs(bm_pale, sx * 6.08, 0.0, 2.65, 1.24, 1.60, 1.24, segs=6)
        for imx in (sx * 4.76, sx * 7.42):
            add_box(bm_pale, imx, 0.0, 2.62, 0.42, 1.28, 0.26)
        add_box(bm_iron, sx * 6.08, 0.0, 3.35, 2.85, 0.08, 0.08)
        for bi in range(-2, 3):
            add_box(bm_iron, sx * 6.08 + bi * 0.50, 0.0, 1.72, 0.05, 0.05, 3.28)

        # Flanking perimeter murete + wrought-iron reja bays (x = ±8.84..±12.52)
        if sx == -1:
            add_fence_bay(bm_pink, bm_pale, bm_iron, -12.52, -8.84, y=0.0)
        else:
            add_fence_bay(bm_pink, bm_pale, bm_iron, 8.84, 12.52, y=0.0)

        # Double ornate central wrought-iron gate swung welcomingly inward
        add_iron_gate_leaf(bm_iron, bm_brass, sx * 2.95, -0.10, side=sx, width=2.72, open_angle_deg=32.0)

        # Flanking colonial street lamps on the front apron (+Y in Blender -> -Z in glTF)
        add_colonial_lamp(bm_iron, bm_lamp, sx * 5.05, 1.72, skirt_z=-0.45)

    # Central semicircular stone arch spanning between inner piers (bright pale cream cantera)
    add_arch_voussoirs(bm_pale, 0.0, 0.0, 3.45, 2.86, 3.42, 1.72, segs=10)
    # Carved keystone block crowning the arch (sits cleanly BELOW the plaque!)
    add_box(bm_pale, 0.0, 0.0, 6.46, 0.68, 1.88, 0.56)

    # Main classical entablature & projecting cornice in bright cream cantera
    add_box(bm_pale, 0.0, 0.0, 7.22, 9.55, 1.82, 1.32)
    add_box(bm_pale, 0.0, 0.0, 7.98, 10.45, 2.24, 0.34)
    add_box(bm_pale, 0.0, 0.0, 8.28, 9.85, 1.92, 0.28)

    # Ornate colonial central crest (Baroque remate) + crisp white upper volutes + top urn finial
    add_box(bm_pale, 0.0, 0.0, 8.95, 4.40, 1.05, 1.15)
    add_arch_voussoirs(bm_pale, 0.0, 0.0, 9.05, 0.90, 2.05, 1.18, segs=8)
    add_baroque_white_scroll(bm_pale, -1.95, -4.15, z_high=9.60, z_low=8.32, y=0.0, depth=0.82, segs=4, bm_fill=bm_pale, z_base=8.28)
    add_baroque_white_scroll(bm_pale, 1.95, 4.15, z_high=9.60, z_low=8.32, y=0.0, depth=0.82, segs=4, bm_fill=bm_pale, z_base=8.28)
    add_copon_urn(bm_pale, 0.0, 0.0, 11.02, scale=1.18)
    for sx in (-1, 1):
        add_copon_urn(bm_pale, sx * 4.35, 0.0, 8.15, scale=0.88)

    # Central bronze emblem medallion framed cleanly inside the remate face (front +Y and back -Y)
    for sy in (-1, 1):
        add_cyl(
            bm_iron,
            0.0,
            sy * 0.59,
            9.15,
            0.62,
            0.62,
            0.10,
            segs=8,
            rot_mat=Matrix.Rotation(math.pi * 0.5, 4, 'X'),
        )
        add_cyl(
            bm_brass,
            0.0,
            sy * 0.65,
            9.15,
            0.46,
            0.46,
            0.10,
            segs=8,
            rot_mat=Matrix.Rotation(math.pi * 0.5, 4, 'X'),
        )

    # Horizontal brass hanger rods for front civic banners
    for sx in (-1, 1):
        add_box(bm_brass, sx * 3.78, 1.03, 5.20, 1.04, 0.08, 0.08)

    # Finalize batched masonry, terracotta orange wings, iron, brass & glowing lamp meshes
    finalize_bm("Alameda_CanteraRosa", bm_pink, mat_pink, uv_scale=0.30)
    finalize_bm("Alameda_CanteraPale", bm_pale, mat_pale, uv_scale=0.34)
    finalize_bm("Alameda_TerracottaWings", bm_orange, mat_orange, uv_scale=0.26)
    finalize_bm("Alameda_WroughtIron", bm_iron, mat_iron, uv_scale=0.85)
    finalize_bm("Alameda_Brass", bm_brass, mat_brass, uv_scale=1.0)
    finalize_bm("Alameda_LampGlobes", bm_lamp, mat_lamp, uv_scale=1.0)

    # ALAMEDA HIDALGO plaque on frieze (clear above keystone! front +Y -> glTF -Z; rear inside park)
    add_uv_quad(
        "Alameda_Plaque_Front",
        (2.45, 0.97, 6.84),
        (-2.45, 0.97, 6.84),
        (-2.45, 0.97, 7.76),
        (2.45, 0.97, 7.76),
        mat_plaque,
    )
    add_uv_quad(
        "Alameda_Plaque_Back",
        (-2.45, -0.97, 6.84),
        (2.45, -0.97, 6.84),
        (2.45, -0.97, 7.76),
        (-2.45, -0.97, 7.76),
        mat_plaque,
    )

    # Pair of civic burgundy-gold vertical banners hanging cleanly in front of pier molding (y = 1.03)
    for sx in (-1, 1):
        bx = sx * 3.78
        add_uv_quad(
            f"Alameda_Banner_{'L' if sx < 0 else 'R'}",
            (bx + 0.44, 1.03, 3.10),
            (bx - 0.44, 1.03, 3.10),
            (bx - 0.44, 1.03, 5.18),
            (bx + 0.44, 1.03, 5.18),
            mat_banner,
        )

    # Compute exact stats before exporting
    total_tris = 0
    for obj in bpy.data.objects:
        if obj.type == "MESH":
            obj.data.calc_loop_triangles()
            total_tris += len(obj.data.loop_triangles)
    print(f"ALAMEDA_TRIS={total_tris}")

    # Export clean glTF binary (Y-up, materials & packed Nearest textures included)
    os.makedirs(os.path.dirname(OUT_GLB), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=OUT_GLB,
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_materials="EXPORT",
        export_texcoords=True,
        export_normals=True,
    )
    glb_size = os.path.getsize(OUT_GLB)
    print(f"ALAMEDA_GLB_BYTES={glb_size}")

    # -----------------------------------------------------------------------
    # Render 3 dusk-lit PS1 preview PNGs (front-3/4, close-up arch, rear-3/4)
    # -----------------------------------------------------------------------
    if os.environ.get("SKIP_RENDERS") == "1":
        return

    os.makedirs(PREVIEW_DIR, exist_ok=True)
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE_NEXT"
    scene.render.resolution_x = 960
    scene.render.resolution_y = 540
    scene.eevee.taa_render_samples = 16
    scene.view_settings.view_transform = "Standard"

    # Subtle ground plane strictly for preview rendering (NOT exported to .glb!)
    g_bm = bmesh.new()
    add_box(g_bm, 0.0, 0.0, -0.05, 80.0, 80.0, 0.10)
    g_mat = make_solid_mat("Preview_Ground", (0.28, 0.25, 0.23), roughness=0.95)
    finalize_bm("Preview_Ground", g_bm, g_mat, uv_scale=0.1)

    # Warm dusk Querétaro sky world
    world = bpy.data.worlds.new("DuskWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes["Background"]
    bg.inputs["Color"].default_value = (0.34, 0.20, 0.30, 1.0)
    bg.inputs["Strength"].default_value = 0.9

    # Low warm sunset key light from front-left (+Y, -X in Blender)
    sun_data = bpy.data.lights.new("SunKey", type="SUN")
    sun_data.energy = 3.2
    sun_data.color = (1.0, 0.72, 0.46)
    sun = bpy.data.objects.new("SunKey", sun_data)
    sun.rotation_euler = (math.radians(62), 0.0, math.radians(142))
    bpy.context.collection.objects.link(sun)

    # Cool violet dusk fill from opposite side
    fill_data = bpy.data.lights.new("FillLight", type="SUN")
    fill_data.energy = 0.8
    fill_data.color = (0.58, 0.56, 0.92)
    fill = bpy.data.objects.new("FillLight", fill_data)
    fill.rotation_euler = (math.radians(55), 0.0, math.radians(-35))
    bpy.context.collection.objects.link(fill)

    # Subtle warm point lights inside the two lantern globes
    for sx in (-1, 1):
        ld = bpy.data.lights.new(f"Lamp_{sx}", type="POINT")
        ld.energy = 140.0
        ld.color = (1.0, 0.74, 0.34)
        ld.shadow_soft_size = 0.35
        lo = bpy.data.objects.new(f"Lamp_{sx}", ld)
        lo.location = (sx * 5.05, 1.72, 4.56)
        bpy.context.collection.objects.link(lo)

    cam_data = bpy.data.cameras.new("PreviewCam")
    cam_data.lens = 30.0
    cam = bpy.data.objects.new("PreviewCam", cam_data)
    bpy.context.collection.objects.link(cam)
    scene.camera = cam

    def render_view(pos, target, filename, lens=30.0):
        cam_data.lens = lens
        cam.location = Vector(pos)
        direction = Vector(target) - cam.location
        cam.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
        scene.render.filepath = os.path.join(PREVIEW_DIR, filename)
        bpy.ops.render.render(write_still=True)
        print(f"RENDERED {scene.render.filepath}")

    # Front-3/4 (Blender +Y = glTF -Z = avenue front!)
    render_view((16.5, 22.0, 6.2), (0.0, 0.0, 4.2), "alameda_facade_front34.png", lens=28.0)
    # Close-up of central portal arch, plaque, banners, iron gates & lamps
    render_view((4.2, 13.5, 4.6), (0.0, 0.0, 4.8), "alameda_facade_closeup.png", lens=32.0)
    # Rear-3/4 (from inside Alameda park looking outward toward avenue)
    render_view((-15.0, -21.0, 6.4), (0.0, 0.0, 4.2), "alameda_facade_rear34.png", lens=28.0)


if __name__ == "__main__":
    build_scene()
