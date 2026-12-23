"""
Build the 2013 Nissan March (K13, gris plata / titanio, plate 236-YPM) hero model
in Blender 4.5 LTS headless, matching PS1 / soft-nostalgia aesthetic (ESTETICA.md).

Run:
  /Applications/Blender.app/Contents/MacOS/Blender --background --python scripts/blender/build_march_2013.py

Outputs:
  public/models/march_2013.glb
  (plus 3 preview PNGs in the configured preview directory, outside the repo)
"""

import math
import os
import numpy as np
import bpy
import bmesh
from mathutils import Vector, Matrix

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
OUT_GLB = os.path.join(REPO_ROOT, "public", "models", "march_2013.glb")
PREVIEW_DIR = os.environ.get(
    "MARCH_PREVIEW_DIR",
    "/Users/user/.gemini/antigravity/brain/1cc6408c-61f5-46b1-ac5d-61b83dc82917",
)
os.makedirs(os.path.dirname(OUT_GLB), exist_ok=True)
os.makedirs(PREVIEW_DIR, exist_ok=True)

# ---------------------------------------------------------------------------
# Tiny 5x7 bitmap font for crisp pixel-art plate & badge textures
# ---------------------------------------------------------------------------
FONT_5X7 = {
    "0": ["01110", "10001", "10011", "10101", "11001", "10001", "01110"],
    "1": ["00100", "01100", "00100", "00100", "00100", "00100", "01110"],
    "2": ["01110", "10001", "00001", "00110", "01000", "10000", "11111"],
    "3": ["11110", "00001", "00001", "01110", "00001", "00001", "11110"],
    "4": ["00010", "00110", "01010", "10010", "11111", "00010", "00010"],
    "5": ["11111", "10000", "11110", "00001", "00001", "10001", "01110"],
    "6": ["00110", "01000", "10000", "11110", "10001", "10001", "01110"],
    "7": ["11111", "00001", "00010", "00100", "01000", "01000", "01000"],
    "8": ["01110", "10001", "10001", "01110", "10001", "10001", "01110"],
    "9": ["01110", "10001", "10001", "01111", "00001", "00010", "01100"],
    "-": ["00000", "00000", "00000", "11111", "00000", "00000", "00000"],
    " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
    "A": ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
    "C": ["01110", "10001", "10000", "10000", "10000", "10001", "01110"],
    "D": ["11100", "10010", "10001", "10001", "10001", "10010", "11100"],
    "E": ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
    "H": ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
    "I": ["01110", "00100", "00100", "00100", "00100", "00100", "01110"],
    "M": ["10001", "11011", "10101", "10101", "10001", "10001", "10001"],
    "N": ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
    "O": ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
    "P": ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
    "R": ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
    "S": ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
    "U": ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
    "V": ["10001", "10001", "10001", "10001", "10001", "01010", "00100"],
    "Y": ["10001", "10001", "01010", "00100", "00100", "00100", "00100"],
}


def draw_text(img, text, x0, y0, scale_x, scale_y, color, spacing=1):
    h, w, _ = img.shape
    cx = x0
    for ch in text.upper():
        glyph = FONT_5X7.get(ch, FONT_5X7[" "])
        for ry, row in enumerate(glyph):
            for rx, bit in enumerate(row):
                if bit == "1":
                    px0 = cx + rx * scale_x
                    py0 = y0 + ry * scale_y
                    px1 = min(w, px0 + scale_x)
                    py1 = min(h, py0 + scale_y)
                    if px0 >= 0 and py0 >= 0 and px1 > px0 and py1 > py0:
                        img[py0:py1, px0:px1] = color
        cx += (5 + spacing) * scale_x


def make_bpy_image(name, rgba_uint8_topdown, colorspace="sRGB"):
    h, w, _ = rgba_uint8_topdown.shape
    img = bpy.data.images.new(name=name, width=w, height=h, alpha=True, float_buffer=False)
    img.colorspace_settings.name = colorspace
    arr = np.flipud(rgba_uint8_topdown).astype(np.float32) / 255.0
    img.pixels.foreach_set(arr.ravel())
    img.pack()
    return img


def make_tex_march_body():
    # Silky pewter-silver metallic matching IMG_3152.MOV (~#a2abad) with subtle PS1 speckle & rocker grime
    w, h = 128, 128
    yy, xx = np.mgrid[0:h, 0:w]
    t_v = yy / float(h - 1)  # 0 = top (roof), 1 = bottom (rocker)
    r = 172 - 18 * (t_v ** 1.7)
    g = 180 - 18 * (t_v ** 1.7)
    b = 182 - 17 * (t_v ** 1.7)
    # Soft lower road-dust grime along the bottom skirt (ESTETICA.md)
    grime = np.clip((t_v - 0.78) / 0.22, 0.0, 1.0)
    r -= grime * 28.0
    g -= grime * 29.0
    b -= grime * 30.0
    rng = np.random.default_rng(2013)
    noise = rng.integers(-3, 4, size=(h, w)).astype(np.float32)
    base = np.zeros((h, w, 4), dtype=np.float32)
    base[..., 0] = np.clip(r + noise, 0, 255)
    base[..., 1] = np.clip(g + noise, 0, 255)
    base[..., 2] = np.clip(b + noise, 0, 255)
    base[..., 3] = 255
    return make_bpy_image("tex_march_body", base.astype(np.uint8))


def make_tex_headlight():
    # Real 2013 K13 headlight: multi-reflector chrome bowl, warm halogen bulb, subtle amber top corner
    w, h = 128, 128
    yy, xx = np.mgrid[0:h, 0:w]
    nx = (xx - w * 0.5) / (w * 0.48)
    ny = (yy - h * 0.5) / (h * 0.48)
    rad = np.sqrt(nx * nx + ny * ny)
    img = np.zeros((h, w, 4), dtype=np.float32)
    base = 228 - 44 * np.clip(rad, 0, 1.0)
    flutes = 8.0 * np.sin(nx * 16.0) * np.exp(-rad * 1.4)
    img[..., 0] = np.clip(base + flutes + 8, 0, 255)
    img[..., 1] = np.clip(base + flutes + 10, 0, 255)
    img[..., 2] = np.clip(base + flutes + 12, 0, 255)
    img[..., 3] = 255
    bulb = np.exp(-((nx) ** 2 + (ny - 0.04) ** 2) * 12.0)
    img[..., 0] = np.clip(img[..., 0] + bulb * 42, 0, 255)
    img[..., 1] = np.clip(img[..., 1] + bulb * 40, 0, 255)
    img[..., 2] = np.clip(img[..., 2] + bulb * 32, 0, 255)
    amber = np.exp(-((nx - 0.34) ** 2 + (ny + 0.48) ** 2) * 20.0)
    img[..., 0] = np.clip(img[..., 0] * (1 - amber * 0.35) + amber * 92, 0, 255)
    img[..., 1] = np.clip(img[..., 1] * (1 - amber * 0.45) + amber * 66, 0, 255)
    img[..., 2] = np.clip(img[..., 2] * (1 - amber * 0.78), 0, 255)
    rim = np.clip((rad - 0.86) / 0.14, 0.0, 1.0)
    img[..., :3] = img[..., :3] * (1.0 - rim[..., None]) + np.array([72, 76, 80]) * rim[..., None]
    return make_bpy_image("tex_headlight", img.astype(np.uint8))


def make_tex_taillight():
    # Exact 2013 K13 taillight from f_13.jpg / f_25.jpg: red upper dome + 2 clear bands + thin red rim
    w, h = 128, 128
    yy, xx = np.mgrid[0:h, 0:w]
    tv = yy / float(h - 1)  # 0=top, 1=bottom
    tu = xx / float(w - 1)
    img = np.zeros((h, w, 4), dtype=np.uint8)
    img[..., 0] = 200
    img[..., 1] = 24
    img[..., 2] = 30
    img[..., 3] = 255
    top_hi = (tv > 0.10) & (tv < 0.36) & (tu > 0.22) & (tu < 0.78)
    img[top_hi] = [235, 48, 50, 255]
    b1 = (tv >= 0.43) & (tv < 0.62) & (tu > 0.10) & (tu < 0.90)
    img[b1] = [226, 226, 232, 255]
    img[b1 & ((yy % 6) < 2)] = [194, 196, 204, 255]
    div = (tv >= 0.62) & (tv < 0.70) & (tu > 0.08) & (tu < 0.92)
    img[div] = [184, 32, 36, 255]
    b2 = (tv >= 0.70) & (tv < 0.90) & (tu > 0.12) & (tu < 0.88)
    img[b2] = [220, 222, 228, 255]
    img[b2 & ((yy % 6) < 2)] = [186, 188, 196, 255]
    edge = (tu < 0.06) | (tu > 0.94) | (tv < 0.04) | (tv > 0.96)
    img[edge] = [165, 160, 164, 255]
    return make_bpy_image("tex_taillight", img)


def make_tex_plate():
    w, h = 128, 64
    img = np.full((h, w, 4), [22, 24, 28, 255], dtype=np.uint8)
    img[9:h - 10, 6:w - 6] = [234, 238, 234, 255]
    img[10:13, 8:w - 8] = [118, 146, 138, 255]
    img[h - 14:h - 11, 8:w - 8] = [94, 128, 120, 255]
    draw_text(img, "NISSAN", 43, 2, 1, 1, [205, 210, 215, 255], spacing=1)
    draw_text(img, "NISMO", 14, h - 8, 1, 1, [205, 210, 215, 255], spacing=1)
    draw_text(img, "R", 98, h - 8, 1, 1, [220, 224, 228, 255], spacing=1)
    draw_text(img, "236-YPM", 15, 21, 2, 3, [20, 24, 30, 255], spacing=2)
    return make_bpy_image("tex_plate_236ypm", img)


def make_tex_nissan_badge():
    w, h = 64, 64
    yy, xx = np.mgrid[0:h, 0:w]
    nx = (xx - w * 0.5) / (w * 0.44)
    ny = (yy - h * 0.5) / (h * 0.44)
    rad = np.sqrt(nx * nx + ny * ny)
    img = np.zeros((h, w, 4), dtype=np.uint8)
    img[(rad >= 0.68) & (rad <= 0.98)] = [228, 235, 240, 255]
    img[rad < 0.68] = [52, 58, 66, 255]
    img[(np.abs(ny) < 0.24) & (np.abs(nx) < 1.02)] = [228, 235, 240, 255]
    draw_text(img, "NISSAN", 13, 28, 1, 1, [28, 32, 38, 255], spacing=1)
    return make_bpy_image("tex_nissan_badge", img)


def make_tex_march_decal():
    w, h = 128, 32
    img = np.zeros((h, w, 4), dtype=np.uint8)
    draw_text(img, "MARCH", 18, 9, 3, 2, [34, 38, 44, 215], spacing=2)
    draw_text(img, "MARCH", 16, 7, 3, 2, [235, 240, 244, 255], spacing=2)
    return make_bpy_image("tex_march_decal", img)


def make_tex_pure_drive():
    w, h = 64, 32
    img = np.zeros((h, w, 4), dtype=np.uint8)
    img[8:24, 6:58] = [24, 134, 188, 255]
    img[8:13, 6:58] = [202, 218, 230, 255]
    img[19:24, 6:58] = [184, 204, 220, 255]
    draw_text(img, "PURE", 14, 13, 1, 1, [244, 248, 255, 255], spacing=1)
    return make_bpy_image("tex_pure_drive", img)


def make_tex_glass():
    w, h = 64, 64
    yy, xx = np.mgrid[0:h, 0:w]
    tv = yy / float(h - 1)
    tu = xx / float(w - 1)
    img = np.zeros((h, w, 4), dtype=np.float32)
    r = 24 + 18 * (1.0 - tv)
    g = 36 + 24 * (1.0 - tv)
    b = 48 + 34 * (1.0 - tv)
    refl = np.exp(-((tu * 0.65 + tv * 0.85 - 0.72) * 3.8) ** 2) * 20.0
    img[..., 0] = np.clip(r + refl, 0, 255)
    img[..., 1] = np.clip(g + refl * 1.1, 0, 255)
    img[..., 2] = np.clip(b + refl * 1.3, 0, 255)
    img[..., 3] = 255
    return make_bpy_image("tex_glass", img.astype(np.uint8))


def make_tex_tire():
    w, h = 64, 64
    yy, xx = np.mgrid[0:h, 0:w]
    img = np.full((h, w, 4), [28, 30, 34, 255], dtype=np.uint8)
    img[(yy % 8) < 2] = [20, 22, 26, 255]
    return make_bpy_image("tex_tire", img)


# ---------------------------------------------------------------------------
# Material helpers (PS1 Nearest / Closest interpolation)
# ---------------------------------------------------------------------------
def build_mat(
    name,
    base_color=(0.65, 0.68, 0.70, 1.0),
    metallic=0.0,
    roughness=0.5,
    image=None,
    alpha_clip=False,
    emissive_color=None,
    emissive_strength=0.0,
    use_emissive_tex=False,
):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    nodes.clear()

    out = nodes.new("ShaderNodeOutputMaterial")
    bsdf = nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Base Color"].default_value = base_color
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = 0.5
    links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    tex_node = None
    if image is not None:
        tex_node = nodes.new("ShaderNodeTexImage")
        tex_node.image = image
        tex_node.interpolation = "Closest"
        links.new(tex_node.outputs["Color"], bsdf.inputs["Base Color"])
        if alpha_clip:
            links.new(tex_node.outputs["Alpha"], bsdf.inputs["Alpha"])
            if hasattr(mat, "blend_method"):
                mat.blend_method = "CLIP"
            if hasattr(mat, "alpha_threshold"):
                mat.alpha_threshold = 0.45

    if emissive_strength > 0.0:
        bsdf.inputs["Emission Strength"].default_value = emissive_strength
        if use_emissive_tex and tex_node is not None:
            links.new(tex_node.outputs["Color"], bsdf.inputs["Emission Color"])
        elif emissive_color is not None:
            bsdf.inputs["Emission Color"].default_value = emissive_color

    return mat


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def create_mesh_obj(name, bm, mat, smooth=True, parent=None):
    mesh = bpy.data.meshes.new(name)
    bm.normal_update()
    bm.to_mesh(mesh)
    bm.free()
    if smooth:
        for p in mesh.polygons:
            p.use_smooth = True
    obj = bpy.data.objects.new(name, mesh)
    if mat is not None:
        if isinstance(mat, (list, tuple)):
            for m in mat:
                obj.data.materials.append(m)
        else:
            obj.data.materials.append(mat)
    bpy.context.collection.objects.link(obj)
    if parent is not None:
        obj.parent = parent
    return obj


# ---------------------------------------------------------------------------
# Smooth sculpted 2013 Nissan March K13 lofted shell (Blender coords: +Y nose, +Z up)
# Exact real footprint: width 1.67 m (x=±0.835), length 3.78 m (y=-1.89..+1.89), height 1.53 m
# ---------------------------------------------------------------------------
SECTIONS = [
    # (y, zBot, zBelt, zTop, wBot, wBelt, wTop, crown)
    (-1.89, 0.34, 0.56, 0.68, 0.52, 0.64, 0.56, 0.025),
    (-1.79, 0.25, 0.72, 0.90, 0.69, 0.78, 0.69, 0.036),
    (-1.58, 0.22, 0.92, 1.09, 0.76, 0.825, 0.71, 0.042),
    (-1.34, 0.21, 0.97, 1.30, 0.78, 0.835, 0.625, 0.050),
    (-1.05, 0.21, 0.97, 1.44, 0.78, 0.835, 0.575, 0.056),
    (-0.62, 0.21, 0.96, 1.47, 0.785, 0.835, 0.570, 0.060),
    (-0.14, 0.21, 0.94, 1.47, 0.785, 0.835, 0.570, 0.062),
    ( 0.28, 0.21, 0.92, 1.45, 0.785, 0.835, 0.575, 0.058),
    ( 0.60, 0.21, 0.90, 1.28, 0.785, 0.835, 0.625, 0.048),
    ( 0.92, 0.21, 0.86, 0.98, 0.78, 0.835, 0.74, 0.036),
    ( 1.24, 0.21, 0.80, 0.93, 0.775, 0.830, 0.745, 0.040),
    ( 1.56, 0.22, 0.70, 0.86, 0.74, 0.805, 0.70, 0.040),
    ( 1.79, 0.25, 0.56, 0.74, 0.66, 0.745, 0.63, 0.035),
    ( 1.89, 0.33, 0.48, 0.60, 0.51, 0.60, 0.49, 0.024),
]


def interp_section(y):
    if y <= SECTIONS[0][0]:
        return SECTIONS[0]
    if y >= SECTIONS[-1][0]:
        return SECTIONS[-1]
    for i in range(len(SECTIONS) - 1):
        y0, y1 = SECTIONS[i][0], SECTIONS[i + 1][0]
        if y0 <= y <= y1:
            t = (y - y0) / (y1 - y0)
            return tuple(SECTIONS[i][k] * (1 - t) + SECTIONS[i + 1][k] * t for k in range(8))
    return SECTIONS[-1]


def sample_section_ring(sec):
    y, zBot, zBelt, zTop, wBot, wBelt, wTop, crown = sec
    zMidL = zBot + (zBelt - zBot) * 0.50
    zMidU = zBelt + (zTop - zBelt) * 0.54
    wMidU = 0.5 * (wBelt + wTop) + 0.024
    wRocker = wBot * 0.62

    # Pinch lower skirt slightly inward at wheel arches so tires clear cleanly
    arch_pinch = 0.0
    for wy in (1.22, -1.10):
        dy = abs(y - wy)
        if dy < 0.36:
            arch_pinch = max(arch_pinch, 0.145 * math.cos(dy / 0.36 * math.pi * 0.5))

    wb = wBot - arch_pinch
    wm = wBelt - arch_pinch * 0.45

    return [
        (0.0, y, zBot),
        (wRocker, y, zBot + 0.012),
        (wb, y, zBot + 0.072),
        (wm, y, zMidL),
        (wBelt, y, zBelt),
        (wMidU, y, zMidU),
        (wTop, y, zTop - 0.035),
        (wTop * 0.62, y, zTop + crown * 0.78),
        (0.0, y, zTop + crown),
        (-wTop * 0.62, y, zTop + crown * 0.78),
        (-wTop, y, zTop - 0.035),
        (-wMidU, y, zMidU),
        (-wBelt, y, zBelt),
        (-wm, y, zMidL),
        (-wb, y, zBot + 0.072),
        (-wRocker, y, zBot + 0.012),
    ]


def eval_body_x(y, z):
    """Exact half-width on the curved upper side wall at (y, z) (matching sample_section_ring)."""
    _, zBot, zBelt, zTop, wBot, wBelt, wTop, _ = interp_section(y)
    zMidU = zBelt + (zTop - zBelt) * 0.54
    wMidU = 0.5 * (wBelt + wTop) + 0.024
    zHigh = zTop - 0.035
    if z <= zBelt:
        return wBelt
    if z <= zMidU:
        t = (z - zBelt) / max(1e-4, zMidU - zBelt)
        return wBelt * (1 - t) + wMidU * t
    if z <= zHigh:
        t = (z - zMidU) / max(1e-4, zHigh - zMidU)
        return wMidU * (1 - t) + wTop * t
    return wTop


def eval_center_y_at_z(z, front=True):
    """Estimate exact nose (+Y) or tail (-Y) centerline Y coordinate at given Z."""
    pts = SECTIONS[-4:] if front else SECTIONS[:5]
    # Walk from bottom to top of nose/tail
    pairs = sorted([(s[3] + s[7], s[0]) for s in pts]) if front else sorted([(s[3] + s[7], s[0]) for s in pts])
    if z <= pairs[0][0]:
        return pairs[0][1]
    if z >= pairs[-1][0]:
        return pairs[-1][1]
    for i in range(len(pairs) - 1):
        z0, y0 = pairs[i]
        z1, y1 = pairs[i + 1]
        if z0 <= z <= z1:
            t = (z - z0) / max(1e-4, z1 - z0)
            return y0 * (1 - t) + y1 * t
    return pairs[-1][1]


def build_body_shell(mat_body, parent):
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    rings = [sample_section_ring(s) for s in SECTIONS]
    n_ring = len(rings[0])
    v_rings = [[bm.verts.new(pt) for pt in r] for r in rings]

    for r in range(len(v_rings) - 1):
        ra = v_rings[r]
        rb = v_rings[r + 1]
        for i in range(n_ring):
            ni = (i + 1) % n_ring
            f = bm.faces.new((ra[i], ra[ni], rb[ni], rb[i]))
            for loop in f.loops:
                co = loop.vert.co
                # Smooth UV mapping along body perimeter so hood & tailgate don't streak!
                u = (co.y + 1.92) / 3.84
                v = 1.0 - np.clip(co.z / 1.54, 0.0, 1.0)
                loop[uv_layer].uv = (u, v)

    rear_c = bm.verts.new((0.0, -1.915, 0.50))
    for i in range(n_ring):
        ni = (i + 1) % n_ring
        f = bm.faces.new((rear_c, v_rings[0][ni], v_rings[0][i]))
        for loop in f.loops:
            loop[uv_layer].uv = (0.04, 1.0 - np.clip(loop.vert.co.z / 1.54, 0.0, 1.0))

    front_c = bm.verts.new((0.0, 1.915, 0.45))
    last = v_rings[-1]
    for i in range(n_ring):
        ni = (i + 1) % n_ring
        f = bm.faces.new((front_c, last[i], last[ni]))
        for loop in f.loops:
            loop[uv_layer].uv = (0.96, 1.0 - np.clip(loop.vert.co.z / 1.54, 0.0, 1.0))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return create_mesh_obj("March_Body", bm, mat_body, smooth=True, parent=parent)


def build_conformal_side_glass(mat_glass, mat_trim, parent):
    """Arched K13 semicircular side window with 3-row vertical curvature so ZERO paint pokes through!"""
    bm_g = bmesh.new()
    uv_g = bm_g.loops.layers.uv.new("UVMap")
    bm_t = bmesh.new()

    y_pts = [-1.04, -0.78, -0.44, -0.06, 0.28, 0.56, 0.80]
    z_bot = [1.020, 0.998, 0.980, 0.965, 0.950, 0.935, 0.925]
    z_top = [1.145, 1.320, 1.395, 1.400, 1.365, 1.240, 1.005]
    v_fracs = [0.0, 0.48, 1.0]

    for side in (-1.0, 1.0):
        # 3 rows (bot, mid, top) following exact body curvature!
        t_rows = []
        g_rows = []
        for vf in v_fracs:
            tr = []
            gr = []
            for i, y in enumerate(y_pts):
                zt_pad = z_top[i] + 0.025
                zb_pad = z_bot[i] - 0.024
                z_t = zb_pad + (zt_pad - zb_pad) * vf
                x_t = eval_body_x(y, z_t) + 0.015
                tr.append(bm_t.verts.new((side * x_t, y, z_t)))

                z_g = z_bot[i] + (z_top[i] - z_bot[i]) * vf
                x_g = eval_body_x(y, z_g) + 0.024
                gr.append(bm_g.verts.new((side * x_g, y, z_g)))
            t_rows.append(tr)
            g_rows.append(gr)

        for r in range(len(v_fracs) - 1):
            for i in range(len(y_pts) - 1):
                if side > 0:
                    bm_t.faces.new((t_rows[r][i], t_rows[r + 1][i], t_rows[r + 1][i + 1], t_rows[r][i + 1]))
                    fg = bm_g.faces.new((g_rows[r][i], g_rows[r + 1][i], g_rows[r + 1][i + 1], g_rows[r][i + 1]))
                else:
                    bm_t.faces.new((t_rows[r][i + 1], t_rows[r + 1][i + 1], t_rows[r + 1][i], t_rows[r][i]))
                    fg = bm_g.faces.new((g_rows[r][i + 1], g_rows[r + 1][i + 1], g_rows[r + 1][i], g_rows[r][i]))
                for loop in fg.loops:
                    loop[uv_g].uv = ((loop.vert.co.y + 1.04) / 1.84, (loop.vert.co.z - 0.92) / 0.48)

        # Seamless slanted 2-segment black B-pillar hugging outward outside the glass (shared midpoint => zero jog!)
        p_mid_y0, p_mid_y1, p_z_mid = -0.208, -0.098, 1.18
        for z0, z1, y0b, y1b, y0t, y1t in (
            (0.955, p_z_mid, -0.195, -0.085, p_mid_y0, p_mid_y1),
            (p_z_mid, 1.405, p_mid_y0, p_mid_y1, -0.221, -0.111),
        ):
            vs = [
                bm_t.verts.new((side * (eval_body_x(y0b, z0) + 0.032), y0b, z0)),
                bm_t.verts.new((side * (eval_body_x(y1b, z0) + 0.032), y1b, z0)),
                bm_t.verts.new((side * (eval_body_x(y1t, z1) + 0.032), y1t, z1)),
                bm_t.verts.new((side * (eval_body_x(y0t, z1) + 0.032), y0t, z1)),
            ]
            bm_t.faces.new(vs if side > 0 else vs[::-1])

        # Curved 2-segment rear quarter-window vertical divider bar
        for z0, z1 in ((0.99, 1.16), (1.16, 1.325)):
            y0, y1 = -0.785, -0.755
            vs = [
                bm_t.verts.new((side * (eval_body_x(y0, z0) + 0.031), y0, z0)),
                bm_t.verts.new((side * (eval_body_x(y1, z0) + 0.031), y1, z0)),
                bm_t.verts.new((side * (eval_body_x(y1, z1) + 0.031), y1, z1)),
                bm_t.verts.new((side * (eval_body_x(y0, z1) + 0.031), y0, z1)),
            ]
            bm_t.faces.new(vs if side > 0 else vs[::-1])

    bmesh.ops.recalc_face_normals(bm_t, faces=bm_t.faces)
    bmesh.ops.recalc_face_normals(bm_g, faces=bm_g.faces)
    create_mesh_obj("March_SideGlassTrim", bm_t, mat_trim, smooth=True, parent=parent)
    create_mesh_obj("March_SideGlass", bm_g, mat_glass, smooth=True, parent=parent)


def build_front_and_rear_glass(mat_glass, mat_trim, parent):
    def make_curved_window(name, u_steps, rows, pad):
        bm_g = bmesh.new()
        uv_g = bm_g.loops.layers.uv.new("UVMap")
        bm_t = bmesh.new()
        g_grid = []
        t_grid = []
        for rv, (y_base, z_base, half_w, curve_y, n_dir) in enumerate(rows):
            gr = []
            tr = []
            for ci in range(u_steps + 1):
                s = (ci / u_steps) * 2.0 - 1.0
                x = s * half_w
                y = y_base + curve_y * (1.0 - s * s)
                z = z_base
                gr.append(bm_g.verts.new((x, y + n_dir[0] * pad, z + n_dir[1] * pad)))
                tr.append(bm_t.verts.new((x * 1.045, y + n_dir[0] * (pad - 0.008), z + n_dir[1] * (pad - 0.008))))
            g_grid.append(gr)
            t_grid.append(tr)
        for rv in range(len(rows) - 1):
            v0 = rv / max(1, len(rows) - 1)
            v1 = (rv + 1) / max(1, len(rows) - 1)
            for ci in range(u_steps):
                u0 = ci / max(1, u_steps)
                u1 = (ci + 1) / max(1, u_steps)
                fg = bm_g.faces.new((g_grid[rv][ci], g_grid[rv][ci + 1], g_grid[rv + 1][ci + 1], g_grid[rv + 1][ci]))
                bm_t.faces.new((t_grid[rv][ci], t_grid[rv][ci + 1], t_grid[rv + 1][ci + 1], t_grid[rv + 1][ci]))
                for loop, uv in zip(fg.loops, [(u0, v0), (u1, v0), (u1, v1), (u0, v1)]):
                    loop[uv_g].uv = uv
        bmesh.ops.recalc_face_normals(bm_g, faces=bm_g.faces)
        bmesh.ops.recalc_face_normals(bm_t, faces=bm_t.faces)
        create_mesh_obj(name + "_Trim", bm_t, mat_trim, smooth=True, parent=parent)
        create_mesh_obj(name, bm_g, mat_glass, smooth=True, parent=parent)

    # Smooth windshield (y: 0.90 -> 0.30)
    make_curved_window(
        "March_Windshield",
        5,
        [
            (0.90 - 0.58 * t, 0.958 + 0.49 * t + 0.04 * math.sin(math.pi * t), 0.65 - 0.145 * t, 0.068 - 0.024 * t, (0.58, 0.81))
            for t in [i / 3.0 for i in range(4)]
        ],
        pad=0.052,
    )

    # Rounded rear hatch window matching the plumper rear hatch (f_13.jpg / f_25.jpg)
    make_curved_window(
        "March_RearGlass",
        5,
        [
            (-1.54 + 0.45 * t, 1.075 + 0.365 * t + 0.04 * math.sin(math.pi * t), 0.525 - 0.105 * t + 0.04 * math.sin(math.pi * t), -0.052 + 0.014 * t, (-0.70, 0.71))
            for t in [i / 3.0 for i in range(4)]
        ],
        pad=0.058,
    )


def build_uv_ovoid(name, radii, center, rot_euler, mat, u_seg=10, v_seg=7, parent=None, uv_mode="front"):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=u_seg, v_segments=v_seg, radius=1.0)
    uv_layer = bm.loops.layers.uv.new("UVMap")
    for v in bm.verts:
        v.co.x *= radii[0]
        v.co.y *= radii[1]
        v.co.z *= radii[2]
    for f in bm.faces:
        for loop in f.loops:
            co = loop.vert.co
            if uv_mode == "front":
                u = 0.5 + co.x / (radii[0] * 2.0)
                v = 0.5 + co.y / (radii[1] * 2.0)
            else:
                u = 0.5 + co.x / (radii[0] * 2.0)
                v = 0.5 + co.z / (radii[2] * 2.0)
            loop[uv_layer].uv = (np.clip(u, 0.0, 1.0), np.clip(v, 0.0, 1.0))
    obj = create_mesh_obj(name, bm, mat, smooth=True, parent=parent)
    obj.location = center
    obj.rotation_euler = rot_euler
    return obj


def build_box(name, size, center, mat, rot=(0.0, 0.0, 0.0), parent=None, smooth=False):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    uv_layer = bm.loops.layers.uv.new("UVMap")
    for v in bm.verts:
        v.co.x *= size[0]
        v.co.y *= size[1]
        v.co.z *= size[2]
    for f in bm.faces:
        for loop in f.loops:
            loop[uv_layer].uv = (0.5, 0.5)
    obj = create_mesh_obj(name, bm, mat, smooth=smooth, parent=parent)
    obj.location = center
    obj.rotation_euler = rot
    return obj


def build_plane_decal(name, width, height, center, rot_euler, mat, parent=None):
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    hw, hh = width * 0.5, height * 0.5
    v0 = bm.verts.new((-hw, 0.0, -hh))
    v1 = bm.verts.new((hw, 0.0, -hh))
    v2 = bm.verts.new((hw, 0.0, hh))
    v3 = bm.verts.new((-hw, 0.0, hh))
    f = bm.faces.new((v0, v1, v2, v3))
    for loop, uv in zip(f.loops, [(0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0)]):
        loop[uv_layer].uv = uv
    obj = create_mesh_obj(name, bm, mat, smooth=False, parent=parent)
    obj.location = center
    obj.rotation_euler = rot_euler
    return obj


def build_wheel_wells(mat_trim, parent):
    bm = bmesh.new()
    for sx in (-0.70, 0.70):
        for wy in (1.22, -1.10):
            r = 0.345
            hw = 0.145
            segs = 10
            ring_in = []
            ring_out = []
            for i in range(segs + 1):
                a = math.pi * (i / segs)
                yy = wy + math.cos(a) * r
                zz = 0.305 + math.sin(a) * r
                ring_in.append(bm.verts.new((sx - hw * (1 if sx > 0 else -1), yy, zz)))
                ring_out.append(bm.verts.new((sx + hw * (1 if sx > 0 else -1), yy, zz)))
            for i in range(segs):
                bm.faces.new((ring_in[i], ring_out[i], ring_out[i + 1], ring_in[i + 1]))
            c = bm.verts.new((sx - hw * (1 if sx > 0 else -1), wy, 0.305))
            for i in range(segs):
                bm.faces.new((c, ring_in[i + 1], ring_in[i]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return create_mesh_obj("March_WheelWells", bm, mat_trim, smooth=True, parent=parent)


def build_march_wheel(name, pos, is_right, mat_tire, mat_alloy, mat_hub):
    """Separate wheel object centered at exact axle origin; exact bottom vertex touches z = 0.000!"""
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    r_out = 0.305
    r_rim = 0.195
    hw = 0.102
    segs = 12  # multiple of 4 => exact bottom vertex at a = -pi/2 => z = -0.305!

    profile = [
        (r_rim, -hw * 0.88),
        (r_out * 0.94, -hw),
        (r_out, -hw * 0.72),
        (r_out, hw * 0.72),
        (r_out * 0.94, hw),
        (r_rim, hw * 0.88),
    ]
    rings = []
    for rp, xp in profile:
        ring = []
        for i in range(segs):
            a = (i / segs) * math.tau
            ring.append(bm.verts.new((xp, math.cos(a) * rp, math.sin(a) * rp)))
        rings.append(ring)

    for k in range(len(rings) - 1):
        for i in range(segs):
            ni = (i + 1) % segs
            f = bm.faces.new((rings[k][i], rings[k][ni], rings[k + 1][ni], rings[k + 1][i]))
            f.material_index = 0
            for loop in f.loops:
                loop[uv_layer].uv = (i / segs, k / (len(rings) - 1))

    side_sign = 1.0 if is_right else -1.0
    in_c = bm.verts.new((-side_sign * hw * 0.82, 0.0, 0.0))
    out_c = bm.verts.new((side_sign * hw * 0.72, 0.0, 0.0))
    in_ring = rings[0] if is_right else rings[-1]
    out_ring = rings[-1] if is_right else rings[0]
    for i in range(segs):
        ni = (i + 1) % segs
        f_in = bm.faces.new((in_c, in_ring[ni], in_ring[i]))
        f_in.material_index = 2
        f_out = bm.faces.new((out_c, out_ring[i], out_ring[ni]))
        f_out.material_index = 2

    # 8 wide silver spokes matching real 2013 Nissan March wheel (f_9.jpg)
    spoke_x = side_sign * (hw * 0.84)
    for i in range(8):
        a = (i / 8) * math.tau
        ca, sa = math.cos(a), math.sin(a)
        mat_rot = Matrix.Rotation(a, 4, "X")
        mat_t = Matrix.Translation((spoke_x, ca * 0.095, sa * 0.095))
        res = bmesh.ops.create_cube(bm, size=1.0, matrix=mat_t @ mat_rot @ Matrix.Diagonal((0.032, 0.165, 0.044, 1.0)))
        for v in res["verts"]:
            for f in v.link_faces:
                f.material_index = 1

    res_hub = bmesh.ops.create_icosphere(
        bm,
        subdivisions=1,
        radius=0.056,
        matrix=Matrix.Translation((spoke_x + side_sign * 0.008, 0.0, 0.0)) @ Matrix.Diagonal((0.45, 1.0, 1.0, 1.0)),
    )
    for v in res_hub["verts"]:
        for f in v.link_faces:
            f.material_index = 1

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    obj = create_mesh_obj(name, bm, [mat_tire, mat_alloy, mat_hub], smooth=True)
    obj.location = pos
    return obj


def build_exterior_details(mats, parent):
    # --- 1. FLUSH swept-back ovoid clear headlights (nestled smoothly along hood/fender crown!) ---
    for side in (-1.0, 1.0):
        build_uv_ovoid(
            f"March_Headlight_{'R' if side > 0 else 'L'}",
            radii=(0.155, 0.235, 0.068),
            center=(side * 0.560, 1.575, 0.735),
            rot_euler=(0.45, side * 0.26, side * 0.30),
            mat=mats["headlight"],
            u_seg=8,
            v_seg=6,
            parent=parent,
            uv_mode="front",
        )

    # --- 2. FLUSH vertical rounded red/clear taillights hugging curved rear haunches! ---
    for side in (-1.0, 1.0):
        build_uv_ovoid(
            f"March_Taillight_{'R' if side > 0 else 'L'}",
            radii=(0.115, 0.098, 0.215),
            center=(side * 0.675, -1.640, 0.955),
            rot_euler=(-0.38, side * 0.16, -side * 0.26),
            mat=mats["taillight"],
            u_seg=8,
            v_seg=6,
            parent=parent,
            uv_mode="tail",
        )

    # --- 3. Wide red LED high-mount 3rd brake light tucked flush into rear roof spoiler edge ---
    build_box(
        "March_BrakeLight",
        size=(0.34, 0.062, 0.044),
        center=(0.0, -1.16, 1.448),
        rot=(-0.56, 0.0, 0.0),
        mat=mats["brake"],
        parent=parent,
        smooth=False,
    )

    # --- 4. Sleek smiling lower bumper grille + clearly visible upper grille + chrome smile bar ---
    build_box(
        "March_LowerGrille",
        size=(0.76, 0.08, 0.125),
        center=(0.0, 1.882, 0.405),
        rot=(0.08, 0.0, 0.0),
        mat=mats["trim"],
        parent=parent,
        smooth=True,
    )
    build_box(
        "March_UpperGrille",
        size=(0.66, 0.065, 0.066),
        center=(0.0, 1.884, 0.625),
        rot=(0.18, 0.0, 0.0),
        mat=mats["trim"],
        parent=parent,
        smooth=True,
    )
    build_box(
        "March_ChromeSmileBar",
        size=(0.68, 0.032, 0.022),
        center=(0.0, 1.916, 0.640),
        rot=(0.18, 0.0, 0.0),
        mat=mats["chrome"],
        parent=parent,
        smooth=True,
    )

    # --- 5. Real 236-YPM plates + Nissan badges + MARCH & PURE DRIVE (clearly proud of hatch!) ---
    build_plane_decal(
        "March_FrontPlate",
        0.34, 0.17,
        center=(0.0, 1.936, 0.405),
        rot_euler=(0.0, 0.0, math.pi),
        mat=mats["plate"],
        parent=parent,
    )
    # Exact rear surface Y lookups so every rear emblem sits visibly proud (+0.03..0.04m)!
    y_plate = eval_center_y_at_z(0.505, front=False) - 0.042
    build_plane_decal(
        "March_RearPlate",
        0.34, 0.17,
        center=(0.0, min(y_plate, -1.925), 0.505),
        rot_euler=(-0.10, 0.0, 0.0),
        mat=mats["plate"],
        parent=parent,
    )
    build_plane_decal(
        "March_FrontBadge",
        0.135, 0.135,
        center=(0.0, 1.868, 0.728),
        rot_euler=(0.35, 0.0, math.pi),
        mat=mats["badge"],
        parent=parent,
    )
    # Rear hatch surface sits around y ≈ -1.78 at z=0.88, y ≈ -1.855 at z=0.76 — push proudly outside!
    build_plane_decal(
        "March_RearBadge",
        0.145, 0.145,
        center=(0.0, -1.825, 0.905),
        rot_euler=(-0.38, 0.0, 0.0),
        mat=mats["badge"],
        parent=parent,
    )
    build_box(
        "March_HatchHandle",
        size=(0.16, 0.055, 0.072),
        center=(0.0, -1.862, 0.755),
        rot=(-0.22, 0.0, 0.0),
        mat=mats["body"],
        parent=parent,
        smooth=True,
    )
    build_plane_decal(
        "March_RearWordmark",
        0.29, 0.076,
        center=(-0.38, -1.865, 0.775),
        rot_euler=(-0.24, 0.0, 0.0),
        mat=mats["march_decal"],
        parent=parent,
    )
    build_plane_decal(
        "March_PureDrive",
        0.145, 0.074,
        center=(0.36, -1.865, 0.775),
        rot_euler=(-0.24, 0.0, 0.0),
        mat=mats["pure_drive"],
        parent=parent,
    )

    # --- 6. Body-colored plump side mirrors + stalks + 4 door handles ---
    for side in (-1.0, 1.0):
        build_box(
            f"March_MirrorStalk_{'R' if side > 0 else 'L'}",
            size=(0.09, 0.075, 0.055),
            center=(side * 0.78, 0.62, 0.96),
            mat=mats["trim"],
            parent=parent,
        )
        build_uv_ovoid(
            f"March_Mirror_{'R' if side > 0 else 'L'}",
            radii=(0.105, 0.072, 0.068),
            center=(side * 0.875, 0.61, 0.985),
            rot_euler=(0.0, 0.0, side * 0.14),
            mat=mats["body"],
            u_seg=8,
            v_seg=6,
            parent=parent,
        )
        for hy, hz in ((0.06, 0.855), (-0.64, 0.885)):
            build_box(
                f"March_Handle_{'R' if side > 0 else 'L'}_{hy:.2f}",
                size=(0.044, 0.148, 0.036),
                center=(side * 0.838, hy, hz),
                mat=mats["body"],
                parent=parent,
                smooth=True,
            )

    # --- 7. Wipers (proud outside front windshield & rear glass!) + REARWARD-leaning antenna ---
    build_box("March_Wiper_FL", (0.42, 0.032, 0.024), (-0.18, 0.955, 1.015), rot=(0.65, 0.0, 0.12), mat=mats["trim"], parent=parent)
    build_box("March_Wiper_FR", (0.36, 0.032, 0.024), (0.24, 0.945, 1.015), rot=(0.65, 0.0, -0.06), mat=mats["trim"], parent=parent)
    # Rear wiper pointing left-upwards right outside the rounded rear hatch glass!
    build_box("March_RearWiper", (0.36, 0.030, 0.026), (-0.15, -1.610, 1.145), rot=(-0.72, -0.22, 0.08), mat=mats["trim"], parent=parent)

    # Short black roof antenna leaning BACKWARD (+0.42 around X moves +Z top toward -Y rear!)
    bm_a = bmesh.new()
    bmesh.ops.create_cone(bm_a, cap_ends=True, cap_tris=False, segments=6, radius1=0.012, radius2=0.005, depth=0.30)
    ant = create_mesh_obj("March_Antenna", bm_a, mats["trim"], smooth=False, parent=parent)
    ant.location = (0.0, 0.24, 1.635)
    ant.rotation_euler = (0.42, 0.0, 0.0)

    # Subtle lower black rear bumper diffuser strip
    build_box(
        "March_RearLip",
        size=(1.12, 0.04, 0.038),
        center=(0.0, -1.878, 0.345),
        mat=mats["trim"],
        parent=parent,
        smooth=True,
    )


def render_previews():
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE_NEXT"
    scene.render.resolution_x = 960
    scene.render.resolution_y = 640
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    if hasattr(scene.eevee, "taa_render_samples"):
        scene.eevee.taa_render_samples = 16

    world = bpy.data.worlds.new("MarchPreviewWorld")
    scene.world = world
    world.use_nodes = True
    wnodes = world.node_tree.nodes
    wlinks = world.node_tree.links
    wnodes.clear()
    bg = wnodes.new("ShaderNodeBackground")
    bg.inputs["Color"].default_value = (0.28, 0.22, 0.36, 1.0)
    bg.inputs["Strength"].default_value = 0.85
    wout = wnodes.new("ShaderNodeOutputWorld")
    wlinks.new(bg.outputs["Background"], wout.inputs["Surface"])

    bpy.ops.mesh.primitive_plane_add(size=18.0, location=(0, 0, 0))
    ground = bpy.context.active_object
    ground.name = "_PREVIEW_GROUND"
    gmat = build_mat("_PREVIEW_GROUND_MAT", base_color=(0.14, 0.13, 0.16, 1.0), roughness=0.92)
    ground.data.materials.append(gmat)

    def add_sun(name, loc, target, energy, color):
        ldata = bpy.data.lights.new(name=name, type="SUN")
        ldata.energy = energy
        ldata.color = color
        lobj = bpy.data.objects.new(name, ldata)
        bpy.context.collection.objects.link(lobj)
        lobj.location = loc
        direction = Vector(target) - Vector(loc)
        lobj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
        return lobj

    sun_key = add_sun("_PREVIEW_KEY", (5.0, 6.0, 4.5), (0, 0, 0.6), 3.6, (1.0, 0.84, 0.68))
    sun_fill = add_sun("_PREVIEW_FILL", (-5.0, -4.0, 5.0), (0, 0, 0.6), 1.6, (0.68, 0.78, 1.0))

    cam_data = bpy.data.cameras.new("_PREVIEW_CAM")
    cam_data.lens = 48.0
    cam = bpy.data.objects.new("_PREVIEW_CAM", cam_data)
    bpy.context.collection.objects.link(cam)
    scene.camera = cam

    views = [
        ("march_front34.png", (3.6, 4.1, 1.65), (0.0, 0.10, 0.72)),
        ("march_side.png", (5.5, 0.0, 1.05), (0.0, 0.0, 0.72)),
        ("march_rear34.png", (-3.5, -4.2, 1.72), (0.0, -0.05, 0.72)),
    ]
    for fname, loc, tgt in views:
        cam.location = loc
        direction = Vector(tgt) - Vector(loc)
        cam.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
        scene.render.filepath = os.path.join(PREVIEW_DIR, fname)
        bpy.ops.render.render(write_still=True)

    for obj in [ground, sun_key, sun_fill, cam]:
        bpy.data.objects.remove(obj, do_unlink=True)


def compute_stats_and_export():
    export_objs = [o for o in bpy.data.objects if not o.name.startswith("_PREVIEW")]
    bpy.ops.object.select_all(action="DESELECT")
    total_tris = 0
    min_co = Vector((1e9, 1e9, 1e9))
    max_co = Vector((-1e9, -1e9, -1e9))
    mats_seen = set()

    for o in export_objs:
        o.select_set(True)
        if o.type == "MESH":
            for p in o.data.polygons:
                total_tris += max(0, len(p.vertices) - 2)
            for c in o.bound_box:
                wc = o.matrix_world @ Vector(c)
                min_co.x = min(min_co.x, wc.x)
                min_co.y = min(min_co.y, wc.y)
                min_co.z = min(min_co.z, wc.z)
                max_co.x = max(max_co.x, wc.x)
                max_co.y = max(max_co.y, wc.y)
                max_co.z = max(max_co.z, wc.z)
            for m in o.data.materials:
                if m is not None:
                    mats_seen.add(m.name)

    print(f"[MARCH] Triangles: {total_tris}")
    print(f"[MARCH] Materials: {sorted(mats_seen)}")
    print(
        f"[MARCH] Blender bbox: "
        f"X[{min_co.x:.3f}..{max_co.x:.3f}] (W={max_co.x - min_co.x:.3f}), "
        f"Y[{min_co.y:.3f}..{max_co.y:.3f}] (L={max_co.y - min_co.y:.3f}), "
        f"Z[{min_co.z:.3f}..{max_co.z:.3f}] (H={max_co.z - min_co.z:.3f})"
    )

    bpy.ops.export_scene.gltf(
        filepath=OUT_GLB,
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=True,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_image_format="AUTO",
    )
    size_kb = os.path.getsize(OUT_GLB) / 1024.0
    print(f"[MARCH] Exported {OUT_GLB} ({size_kb:.1f} KB)")


def main():
    reset_scene()

    tex_body = make_tex_march_body()
    tex_hl = make_tex_headlight()
    tex_tl = make_tex_taillight()
    tex_plate = make_tex_plate()
    tex_badge = make_tex_nissan_badge()
    tex_march = make_tex_march_decal()
    tex_pure = make_tex_pure_drive()
    tex_glass = make_tex_glass()
    tex_tire = make_tex_tire()

    mats = {
        "body": build_mat("Mat_MarchBody", base_color=(0.65, 0.69, 0.70, 1.0), metallic=0.45, roughness=0.28, image=tex_body),
        "glass": build_mat("Mat_Glass", base_color=(0.11, 0.16, 0.21, 1.0), metallic=0.20, roughness=0.08, image=tex_glass),
        "trim": build_mat("Mat_TrimDark", base_color=(0.075, 0.082, 0.095, 1.0), metallic=0.10, roughness=0.72),
        "chrome": build_mat("Mat_Chrome", base_color=(0.88, 0.90, 0.93, 1.0), metallic=0.92, roughness=0.16),
        "tire": build_mat("Mat_Tire", base_color=(0.09, 0.095, 0.105, 1.0), metallic=0.04, roughness=0.88, image=tex_tire),
        "alloy": build_mat("Mat_Alloy", base_color=(0.80, 0.83, 0.86, 1.0), metallic=0.78, roughness=0.26),
        "hub": build_mat("Mat_HubDark", base_color=(0.13, 0.15, 0.17, 1.0), metallic=0.45, roughness=0.60),
        "plate": build_mat("Mat_Plate", base_color=(0.90, 0.92, 0.90, 1.0), metallic=0.10, roughness=0.42, image=tex_plate),
        "badge": build_mat("Mat_NissanBadge", image=tex_badge, metallic=0.72, roughness=0.22, alpha_clip=True),
        "march_decal": build_mat("Mat_MarchDecal", image=tex_march, metallic=0.75, roughness=0.25, alpha_clip=True),
        "pure_drive": build_mat("Mat_PureDrive", image=tex_pure, metallic=0.30, roughness=0.30, alpha_clip=True),
        "headlight": build_mat(
            "Mat_Headlight",
            image=tex_hl,
            metallic=0.25,
            roughness=0.10,
            emissive_strength=1.15,
            use_emissive_tex=True,
        ),
        "taillight": build_mat(
            "Mat_Taillight",
            image=tex_tl,
            metallic=0.10,
            roughness=0.16,
            emissive_strength=1.10,
            use_emissive_tex=True,
        ),
        "brake": build_mat(
            "Mat_BrakeLight",
            base_color=(0.82, 0.06, 0.07, 1.0),
            metallic=0.08,
            roughness=0.18,
            emissive_color=(1.0, 0.08, 0.08, 1.0),
            emissive_strength=1.45,
        ),
    }

    body_root = bpy.data.objects.new("March_BodyGroup", None)
    bpy.context.collection.objects.link(body_root)

    build_body_shell(mats["body"], body_root)
    build_conformal_side_glass(mats["glass"], mats["trim"], body_root)
    build_front_and_rear_glass(mats["glass"], mats["trim"], body_root)
    build_wheel_wells(mats["trim"], body_root)
    build_exterior_details(mats, body_root)

    build_march_wheel("Wheel_FL", (-0.755,  1.22, 0.305), is_right=False, mat_tire=mats["tire"], mat_alloy=mats["alloy"], mat_hub=mats["hub"])
    build_march_wheel("Wheel_FR", ( 0.755,  1.22, 0.305), is_right=True,  mat_tire=mats["tire"], mat_alloy=mats["alloy"], mat_hub=mats["hub"])
    build_march_wheel("Wheel_RL", (-0.755, -1.10, 0.305), is_right=False, mat_tire=mats["tire"], mat_alloy=mats["alloy"], mat_hub=mats["hub"])
    build_march_wheel("Wheel_RR", ( 0.755, -1.10, 0.305), is_right=True,  mat_tire=mats["tire"], mat_alloy=mats["alloy"], mat_hub=mats["hub"])

    render_previews()
    compute_stats_and_export()


if __name__ == "__main__":
    main()
