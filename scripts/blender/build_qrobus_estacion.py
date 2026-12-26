#!/usr/bin/env python3
"""Build the sophisticated QroBus BRT median station (Estacion Alameda hero).

Replaces the bare procedural canopy in living.ts (flat dark slab on posts)
with a Blender model after the real Eje Constitucion de 1917 stations
(Carretas etc.): raised platform with yellow tactile edges and end ramps,
flat white roof slab with black fascia and clerestory, black steel columns,
full-height glass curtain walls with mullions on both long sides, glazed
end walls with sliding doors flanked by stone-clad panels, orange bench
rows, ad panels, validators, hanging sign and under-roof light strips.

Coordinate contract (glTF Y-up via export_yup):
  - Blender X = station length (-28..+28 roof, platform -27..+27)  -> glTF X
  - Blender Y = station width  (-3.8..+3.8 roof)                    -> glTF -Z
  - Blender Z = height, platform bottom at -1.60 (buried skirt),
    platform top 0.90, roof slab centre 4.62                         -> glTF Y
  - Origin = station centre at terrain level (matches the TS `brt` group
    at (-204.1, sampleY, 706.6) rotated by rotC; local X is length).

Run headless:
  /Applications/Blender.app/Contents/MacOS/Blender --background --python-exit-code 1 --python scripts/blender/build_qrobus_estacion.py
Or via Blender MCP: execute_blender_code with
  exec(compile(open(<this file>).read(), <path>, 'exec'), {'__file__': <path>, '__name__': '__main__'})
"""
from __future__ import annotations

import os
from pathlib import Path

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector

try:
    ROOT = Path(__file__).resolve().parents[2]
except NameError:  # exec'd via MCP without __file__
    ROOT = Path("/Users/user/Documents/Queretaro en 3D")
OUT_GLB = ROOT / "public" / "models" / "qrobus_estacion.glb"

# ---------------------------------------------------------------- materials

def principled(mat):
    return next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")


def flat_mat(name, color, roughness=0.7, metallic=0.0, alpha=1.0, emission=None, emission_strength=0.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = principled(mat)
    bsdf.inputs["Base Color"].default_value = (*color, 1.0)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if "Alpha" in bsdf.inputs:
        bsdf.inputs["Alpha"].default_value = alpha
    if emission is not None and "Emission Color" in bsdf.inputs:
        bsdf.inputs["Emission Color"].default_value = (*emission, 1.0)
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    mat.diffuse_color = (*color, alpha)
    return mat


def platform_texture():
    """128px concrete paver texture drawn with numpy (Blender python has no PIL)."""
    rng = np.random.default_rng(7)
    n = 128
    base = np.array([0.80, 0.77, 0.70], dtype=np.float32)
    noise = rng.normal(0, 0.035, (n, n, 1)).astype(np.float32)
    img = np.clip(base[None, None, :] + noise, 0, 1)
    # paver joints every 32 px
    img[::32, :, :] *= 0.72
    img[:, ::32, :] *= 0.72
    # stains
    for _ in range(26):
        y, x = rng.integers(0, n, 2)
        r = int(rng.integers(3, 10))
        img[max(0, y - r):y + r, max(0, x - r):x + r] *= float(rng.uniform(0.88, 0.97))
    rgba = np.dstack([img, np.ones((n, n, 1), dtype=np.float32)]).astype(np.float32)
    image = bpy.data.images.new("StationPlatformTex", n, n, alpha=True)
    image.pixels = rgba.ravel().tolist()
    image.pack()
    return image


def platform_mat():
    mat = bpy.data.materials.new("StationPlatformMat")
    mat.use_nodes = True
    bsdf = principled(mat)
    bsdf.inputs["Roughness"].default_value = 0.92
    tex = mat.node_tree.nodes.new("ShaderNodeTexImage")
    tex.image = platform_texture()
    tex.extension = "REPEAT"
    mat.node_tree.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    return mat


# ---------------------------------------------------------------- geometry collectors

class Collector:
    """One merged BMesh per material (few draw calls in-game)."""

    def __init__(self):
        self.meshes = {}  # name -> (bmesh, uv_layer)

    def _get(self, mat_name):
        if mat_name not in self.meshes:
            bm = bmesh.new()
            uv = bm.loops.layers.uv.new("UVMap")
            self.meshes[mat_name] = (bm, uv)
        return self.meshes[mat_name]

    def box(self, mat_name, center, size, rot_y=0.0, bevel=0.0, uv_scale=0.34):
        bm, uv_layer = self._get(mat_name)
        tmp = bmesh.new()
        bmesh.ops.create_cube(tmp, size=1.0, matrix=Matrix.Diagonal((size[0], size[1], size[2], 1.0)))
        if bevel > 0.0:
            bmesh.ops.bevel(tmp, geom=list(tmp.edges), offset=bevel, segments=1, affect="EDGES", clamp_overlap=True)
        xform = Matrix.Translation(Vector(center))
        if rot_y:
            xform = xform @ Matrix.Rotation(rot_y, 4, "Y")
        vmap = {v: bm.verts.new(xform @ v.co) for v in tmp.verts}
        for f in tmp.faces:
            nf = bm.faces.new([vmap[v] for v in f.verts])
            nf.smooth = False
            for loop in nf.loops:
                co = loop.vert.co
                loop[uv_layer].uv = (co.x * uv_scale, (co.y if abs(center[0]) < 40 else co.y) * uv_scale)
        tmp.free()

    def build(self, mats):
        objs = []
        for mat_name, (bm, _uv) in self.meshes.items():
            mesh = bpy.data.meshes.new(f"Estacion_{mat_name}")
            bm.to_mesh(mesh)
            bm.free()
            obj = bpy.data.objects.new(f"Estacion_{mat_name}", mesh)
            obj.data.materials.append(mats[mat_name])
            bpy.context.collection.objects.link(obj)
            objs.append(obj)
        return objs


# ---------------------------------------------------------------- build

def clear_scene():
    # NOTE: never read_factory_settings here — via MCP it kills the addon
    # socket server. Deleting objects keeps preferences/addons alive.
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    for mesh in list(bpy.data.meshes):
        bpy.data.meshes.remove(mesh)
    for mat in list(bpy.data.materials):
        if mat.users == 0:
            bpy.data.materials.remove(mat)


def build():
    clear_scene()
    mats = {
        "Platform": platform_mat(),
        "Stone": flat_mat("StationStoneMat", (0.52, 0.48, 0.42), roughness=0.95),
        "RoofWhite": flat_mat("StationRoofMat", (0.92, 0.91, 0.88), roughness=0.5, metallic=0.08),
        "Steel": flat_mat("StationSteelMat", (0.09, 0.10, 0.11), roughness=0.42, metallic=0.85),
        "Glass": flat_mat("StationGlassMat", (0.62, 0.78, 0.86), roughness=0.08, metallic=0.0, alpha=0.32),
        "StoneEnd": flat_mat("StationStoneEndMat", (0.78, 0.72, 0.63), roughness=0.9),
        "Bench": flat_mat("StationBenchMat", (0.91, 0.39, 0.11), roughness=0.6),
        "Dark": flat_mat("StationDarkMat", (0.13, 0.14, 0.16), roughness=0.55, metallic=0.4),
        "Teal": flat_mat("StationTealMat", (0.06, 0.46, 0.43), roughness=0.55),
        "Blue": flat_mat("StationBlueMat", (0.08, 0.58, 0.92), roughness=0.55),
        "Yellow": flat_mat("StationYellowMat", (0.97, 0.78, 0.0), roughness=0.8),
        "Grey": flat_mat("StationGreyMat", (0.55, 0.57, 0.58), roughness=0.6, metallic=0.5),
        "LightStrip": flat_mat(
            "StationLightMat", (1.0, 0.95, 0.85), roughness=0.4,
            emission=(1.0, 0.9, 0.7), emission_strength=1.6,
        ),
    }
    c = Collector()

    # Platform + buried skirt + end ramps
    c.box("Stone", (0, 0, -0.8), (54, 6.2, 1.6))
    c.box("Platform", (0, 0, 0.45), (54, 6.2, 0.9), bevel=0.04)
    c.box("Platform", (28.3, 0, 0.42), (3.2, 3.4, 0.16), rot_y=-0.42)
    c.box("Platform", (-28.3, 0, 0.42), (3.2, 3.4, 0.16), rot_y=0.42)

    # Yellow tactile edge strips + door thresholds
    for sy in (-2.8, 2.8):
        c.box("Yellow", (0, sy, 0.93), (52, 0.4, 0.06))
    for sx in (-25, 25):
        c.box("Yellow", (sx, 0, 0.93), (0.5, 1.9, 0.06))

    # Roof: white slab, clerestory spine, black fascia, beams, equipment
    c.box("RoofWhite", (0, 0, 4.62), (56, 7.6, 0.34), bevel=0.05)
    c.box("RoofWhite", (0, 0, 4.88), (44, 3.0, 0.2))
    for sy in (-3.78, 3.78):
        c.box("Steel", (0, sy, 4.4), (56.2, 0.16, 0.6))
    for sx in (-28.05, 28.05):
        c.box("Steel", (sx, 0, 4.4), (0.16, 7.8, 0.6))
    for bx in range(-26, 27, 4):
        c.box("Steel", (bx, 0, 4.34), (0.18, 7.4, 0.24))
    c.box("Grey", (-15, -1.9, 5.05), (3.2, 1.7, 0.45))
    c.box("Grey", (-15, 1.9, 5.05), (3.2, 1.7, 0.45))
    c.box("Grey", (13, 0, 5.08), (4.2, 2.2, 0.55))

    # Columns: centre row + glass corners
    for px in range(-24, 25, 8):
        c.box("Steel", (px, 0, 2.65), (0.34, 0.34, 3.5))
    for sx in (-25, 25):
        for sy in (-2.8, 2.8):
            c.box("Steel", (sx, sy, 2.65), (0.42, 0.42, 3.5))

    # Long-side glass curtain walls with mullions and rails
    for sy in (-2.8, 2.8):
        c.box("Glass", (0, sy, 2.65), (50, 0.06, 3.5))
        c.box("Steel", (0, sy, 4.34), (50, 0.16, 0.18))
        c.box("Steel", (0, sy, 0.98), (50, 0.16, 0.18))
        for mx in range(-25, 26, 2):
            c.box("Steel", (mx, sy, 2.65), (0.1, 0.16, 3.5))

    # End walls: glass + sliding doors + stone-clad flanking panels
    for sx in (-25, 25):
        sgn = 1 if sx > 0 else -1
        c.box("Glass", (sx, 0, 2.65), (0.06, 5.6, 3.5))
        for py in (-0.95, 0.95):
            c.box("Steel", (sx, py, 2.65), (0.16, 0.14, 3.5))
        c.box("Steel", (sx, 0, 4.3), (0.16, 5.8, 0.2))
        for py in (-0.47, 0.47):
            c.box("Glass", (sx + sgn * 0.09, py, 2.4), (0.07, 0.88, 3.0))
        c.box("Steel", (sx + sgn * 0.18, 0, 1.95), (0.07, 1.7, 0.08))
        for py in (-1.95, 1.95):
            c.box("StoneEnd", (sx + sgn * 0.35, py, 2.65), (0.55, 1.7, 3.5))

    # Interior: orange bench rows along both sides
    for sy in (-2.2, 2.2):
        c.box("Bench", (0, sy, 1.32), (44, 0.55, 0.12))
        c.box("Bench", (0, sy + (0.32 if sy < 0 else -0.32), 1.72), (44, 0.1, 0.6))
        for lx in range(-22, 23, 4):
            c.box("Dark", (lx, sy, 1.11), (0.12, 0.45, 0.42))

    # Ad panels on the interior faces + validators
    for i, ax in enumerate((-18, -6, 6, 18)):
        for sy in (-2.62, 2.62):
            c.box("Teal" if (i + (0 if sy < 0 else 1)) % 2 == 0 else "Blue", (ax, sy, 2.7), (3.4, 0.07, 1.7))
    for vx in (-19, 19):
        for vy in (-1.4, 1.4):
            c.box("Dark", (vx, vy, 1.35), (0.45, 0.3, 0.9))
            c.box("Teal", (vx, vy, 1.85), (0.5, 0.35, 0.12))

    # Hanging sign + rods, under-roof light strips
    c.box("Steel", (0, 0, 3.95), (9, 0.16, 0.75))
    for rx in (-3, 3):
        c.box("Steel", (rx, 0, 4.3), (0.06, 0.06, 0.5))
    for sy in (-1.7, 1.7):
        c.box("LightStrip", (0, sy, 4.36), (48, 0.16, 0.07))

    objs = c.build(mats)
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]

    OUT_GLB.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=str(OUT_GLB),
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=True,
        export_materials="EXPORT",
        export_texcoords=True,
        export_normals=True,
        export_image_format="AUTO",
    )
    size = OUT_GLB.stat().st_size
    mesh_objs = [o for o in objs if o.type == "MESH"]
    tris = sum(len(o.data.polygons) for o in mesh_objs)
    print(f"[ESTACION] exported {OUT_GLB} ({size:,} bytes, {len(mesh_objs)} meshes, ~{tris} faces)")


build()
