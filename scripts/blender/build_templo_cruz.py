#!/usr/bin/env python3
"""Build the Templo y Convento de la Santa Cruz hero GLB (Plaza Fundadores).

First INAH-priority church hero (MONUMENTOS-1 inventory,
public/data/monumentos_centro.json): replaces the offset procedural church in
src/city.ts and the raw OSM boxes b[821] (temple, 55x25 m) + b[822] (convent
wing) on their real combined footprint (game x[131..186], z[-46..-11]).

Reference (Wikimedia Commons, Templo de la Santa Cruz, Querétaro):
  - long cream-stucco nave with terracotta gabled roof and a wavy espadaña
    crest along the south eave, arched south door in grey stone surround;
  - tall central bell tower at the nave/front junction: two belfry tiers with
    arched openings and bells, tile dome, lantern and a large iron cross;
  - front block with triangular pediment and a great recessed arched portal
    with sloping buttresses;
  - smaller tile dome over the sanctuary (east end);
  - two-storey convent wing down the south side with flat roof, balconied
    windows and an arched door; wide atrio steps and a green-patina statue
    before the south door.

Coordinate contract (glTF Y-up via export_yup):
  - Blender X = church length, west front at X=-28, sanctuary at X=+28
  - Blender Y = width, +Y north side (plain nave wall), -Y south/plaza side
    (south door, convent wing, atrio steps) -> glTF -Z after export_yup
  - Blender Z = height, buried skirt to -1.60, atrio floor flush at 0
  - Origin = centre of the combined OSM footprint; in-game group at
    (158.5, sampleY, -28.5) with rotation.y ~= 0.114 aligning local +X to the
    footprint's long axis (west front -> east sanctuary).

Run headless:
  /Applications/Blender.app/Contents/MacOS/Blender --background --python-exit-code 1 --python scripts/blender/build_templo_cruz.py
Or via Blender MCP: execute_blender_code with
  exec(compile(open(<this file>).read(), <path>, 'exec'), {'__file__': <path>, '__name__': '__main__'})
"""
from __future__ import annotations

import os
from pathlib import Path

import bmesh
import bpy
from mathutils import Matrix, Vector

try:
    ROOT = Path(__file__).resolve().parents[2]
except NameError:  # exec'd via MCP without __file__
    ROOT = Path("/Users/user/Documents/Queretaro en 3D")
OUT_GLB = ROOT / "public" / "models" / "templo_cruz.glb"


# ---------------------------------------------------------------- materials

def principled(mat):
    return next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")


def flat_mat(name, color, roughness=0.85, metallic=0.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = principled(mat)
    bsdf.inputs["Base Color"].default_value = (*color, 1.0)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    mat.diffuse_color = (*color, 1.0)
    return mat


# ---------------------------------------------------------------- collectors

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

    def box(self, mat_name, center, size, rot_x=0.0, rot_y=0.0, bevel=0.0, uv_scale=0.34):
        bm, uv_layer = self._get(mat_name)
        tmp = bmesh.new()
        bmesh.ops.create_cube(tmp, size=1.0, matrix=Matrix.Diagonal((size[0], size[1], size[2], 1.0)))
        if bevel > 0.0:
            bmesh.ops.bevel(tmp, geom=list(tmp.edges), offset=bevel, segments=1, affect="EDGES", clamp_overlap=True)
        xform = Matrix.Translation(Vector(center))
        if rot_y:
            xform = xform @ Matrix.Rotation(rot_y, 4, "Y")
        if rot_x:
            xform = xform @ Matrix.Rotation(rot_x, 4, "X")
        vmap = {v: bm.verts.new(xform @ v.co) for v in tmp.verts}
        for f in tmp.faces:
            nf = bm.faces.new([vmap[v] for v in f.verts])
            nf.smooth = False
            nf.normal_update()
            for loop in nf.loops:
                co = loop.vert.co
                loop[uv_layer].uv = (co.x * uv_scale, co.z * uv_scale)
        tmp.free()

    def cyl(self, mat_name, center, radius, height, segments=12, radius_top=None, rot_x=0.0, rot_y=0.0, smooth=True):
        bm, uv_layer = self._get(mat_name)
        xform = Matrix.Translation(Vector(center))
        if rot_y:
            xform = xform @ Matrix.Rotation(rot_y, 4, "Y")
        if rot_x:
            xform = xform @ Matrix.Rotation(rot_x, 4, "X")
        before = set(bm.faces)
        bmesh.ops.create_cone(
            bm, cap_ends=True, cap_tris=False, segments=segments,
            radius1=radius, radius2=radius if radius_top is None else radius_top,
            depth=height, matrix=xform,
        )
        for f in [f for f in bm.faces if f not in before]:
            f.smooth = smooth
            for loop in f.loops:
                co = loop.vert.co
                loop[uv_layer].uv = ((co.x + co.y) * 0.34, co.z * 0.34)

    def dome(self, mat_name, center, radii):
        """Squashed icosphere (half buried in its drum reads as a tile dome)."""
        bm, uv_layer = self._get(mat_name)
        xform = Matrix.Translation(Vector(center)) @ Matrix.Diagonal((radii[0], radii[1], radii[2], 1.0))
        before = set(bm.faces)
        bmesh.ops.create_icosphere(bm, subdivisions=2, radius=1.0, matrix=xform)
        for f in [f for f in bm.faces if f not in before]:
            f.smooth = True
            for loop in f.loops:
                co = loop.vert.co
                loop[uv_layer].uv = ((co.x + co.y) * 0.3, co.z * 0.3)

    def prism(self, mat_name, center, length_x, width_y, height):
        """Gabled prism: ridge along X, base at center.z (triangle in YZ)."""
        bm, uv_layer = self._get(mat_name)
        cx, cy, cz = center
        hx, hy = length_x / 2.0, width_y / 2.0
        pts = [
            (cx - hx, cy - hy, cz), (cx - hx, cy + hy, cz), (cx - hx, cy, cz + height),
            (cx + hx, cy - hy, cz), (cx + hx, cy + hy, cz), (cx + hx, cy, cz + height),
        ]
        verts = [bm.verts.new(p) for p in pts]
        faces = [
            (verts[0], verts[3], verts[5], verts[2]),  # south slope
            (verts[1], verts[2], verts[5], verts[4]),  # north slope
            (verts[0], verts[2], verts[1]),            # west gable
            (verts[3], verts[4], verts[5]),            # east gable
            (verts[0], verts[1], verts[4], verts[3]),  # bottom (hidden)
        ]
        for vs in faces:
            nf = bm.faces.new(vs)
            nf.smooth = False
            for loop in nf.loops:
                co = loop.vert.co
                loop[uv_layer].uv = (co.x * 0.34, co.z * 0.34)
        bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))

    def build(self, mats, prefix):
        objs = []
        for mat_name, (bm, _uv) in self.meshes.items():
            mesh = bpy.data.meshes.new(f"{prefix}_{mat_name}")
            bm.to_mesh(mesh)
            bm.free()
            obj = bpy.data.objects.new(f"{prefix}_{mat_name}", mesh)
            obj.data.materials.append(mats[mat_name])
            bpy.context.collection.objects.link(obj)
            objs.append(obj)
        return objs


# ---------------------------------------------------------------- helpers

def cross(c: Collector, mat, x, y, z, scale=1.0):
    c.box(mat, (x, y, z), (0.14 * scale, 0.14 * scale, 3.0 * scale))
    c.box(mat, (x, y, z + 0.7 * scale), (1.5 * scale, 0.14 * scale, 0.14 * scale))


def arch_panel(c: Collector, mat_dark, mat_stone, cx, cy, face, width, height, z_base=0.0):
    """Dark arched opening proud of a wall. face: 'S','N' (walls normal to Y) or 'W','E' (normal to X)."""
    if face in ("S", "N"):
        c.box(mat_dark, (cx, cy, z_base + height / 2), (width, 0.28, height))
        c.cyl(mat_dark, (cx, cy, z_base + height), width / 2, 0.28, segments=12, rot_x=1.5708)
        c.box(mat_stone, (cx - width / 2 - 0.3, cy, z_base + height / 2), (0.55, 0.34, height + 0.4))
        c.box(mat_stone, (cx + width / 2 + 0.3, cy, z_base + height / 2), (0.55, 0.34, height + 0.4))
    else:
        c.box(mat_dark, (cx, cy, z_base + height / 2), (0.28, width, height))
        c.cyl(mat_dark, (cx, cy, z_base + height), width / 2, 0.28, segments=12, rot_y=1.5708)
        c.box(mat_stone, (cx, cy - width / 2 - 0.3, z_base + height / 2), (0.34, 0.55, height + 0.4))
        c.box(mat_stone, (cx, cy + width / 2 + 0.3, z_base + height / 2), (0.34, 0.55, height + 0.4))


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
        "Stucco": flat_mat("CruzStuccoMat", (0.83, 0.71, 0.53), roughness=0.92),
        "StuccoDark": flat_mat("CruzStuccoDarkMat", (0.75, 0.62, 0.45), roughness=0.92),
        "Stone": flat_mat("CruzStoneMat", (0.46, 0.44, 0.40), roughness=0.95),
        "StoneLight": flat_mat("CruzStoneLightMat", (0.68, 0.65, 0.59), roughness=0.9),
        "RoofTile": flat_mat("CruzRoofTileMat", (0.48, 0.24, 0.14), roughness=0.9),
        "DomeTile": flat_mat("CruzDomeTileMat", (0.40, 0.30, 0.21), roughness=0.85),
        "Dark": flat_mat("CruzDarkMat", (0.09, 0.08, 0.07), roughness=0.7),
        "Wood": flat_mat("CruzWoodMat", (0.32, 0.18, 0.09), roughness=0.8),
        "Iron": flat_mat("CruzIronMat", (0.08, 0.08, 0.09), roughness=0.45, metallic=0.6),
        "Patina": flat_mat("CruzPatinaMat", (0.22, 0.48, 0.42), roughness=0.6, metallic=0.3),
        "Bell": flat_mat("CruzBellMat", (0.25, 0.22, 0.18), roughness=0.5, metallic=0.6),
    }
    c = Collector()

    # Buried plinth across the whole combined footprint (never floats)
    c.box("Stone", (0, 0, -0.8), (57, 35.5, 1.6))

    # ---- Nave (north bar) ----
    c.box("Stucco", (2, 7.5, 5.5), (46, 17, 11))                       # X -21..25, Y -1..16
    c.prism("RoofTile", (2, 7.5, 11.0), 47.5, 18.6, 3.2)               # gabled tile roof
    c.box("StoneLight", (2, -1.4, 11.1), (46.5, 0.7, 0.7))             # south eave parapet
    for sx in range(-20, 24, 2):                                       # espadaña scallop crest
        c.cyl("StuccoDark", (sx, -1.4, 11.7), 0.62, 0.8, segments=8)
    for wx in (-16, 8):                                                # south nave windows
        c.box("Dark", (wx, -1.15, 6.6), (1.4, 0.25, 3.2))
        c.box("Stone", (wx, -1.2, 8.45), (1.9, 0.35, 0.4))
        c.box("Stone", (wx, -1.2, 4.8), (1.8, 0.35, 0.35))
    c.box("Dark", (14, -1.15, 5.2), (1.5, 0.25, 2.0))                  # small framed window (ref.)
    c.box("Stone", (14, -1.2, 6.45), (2.0, 0.35, 0.35))
    for wx in (-10, 2, 14):                                            # north nave windows
        c.box("Dark", (wx, 16.15, 6.6), (1.2, 0.25, 2.6))
        c.box("Stone", (wx, 16.2, 8.1), (1.7, 0.35, 0.35))

    # South door with stone surround + statue on the atrio (refs 1-2)
    arch_panel(c, "Dark", "Stone", -8, -1.25, "S", 4.2, 4.6)
    c.box("Wood", (-8.95, -1.35, 1.8), (1.8, 0.2, 3.6))
    c.box("Wood", (-7.05, -1.35, 1.8), (1.8, 0.2, 3.6))
    c.box("Stone", (-8, -2.4, 0.18), (6.0, 1.8, 0.36))
    c.box("Stone", (-8, -4.3, 0.8), (1.3, 1.3, 1.6))                   # statue pedestal
    c.cyl("Patina", (-8, -4.3, 2.4), 0.5, 1.7, segments=8, radius_top=0.34)
    c.dome("Patina", (-8, -4.3, 3.45), (0.3, 0.3, 0.34))

    # Sloping buttresses flanking the front block's south corner (ref. 2)
    c.box("Stone", (-19.5, -3.4, 3.4), (2.0, 3.6, 7.6), rot_x=0.38)
    c.box("Stone", (-19.5, 13.4, 3.4), (2.0, 3.6, 7.6), rot_x=-0.38)

    # ---- Front block (west) with pediment + great arched portal ----
    c.box("Stucco", (-23.5, 4, 6.5), (9, 21, 13))                      # X -28..-19, Y -6.5..14.5
    c.prism("StuccoDark", (-23.5, 4, 13.0), 9.6, 21.6, 3.4)            # pediment gable
    c.box("Stone", (-23.5, 4, 13.15), (9.8, 22.0, 0.5))                # cornice band
    arch_panel(c, "Dark", "Stone", -28.15, 4, "W", 5.0, 6.0)
    c.box("Wood", (-28.3, 2.9, 2.2), (0.2, 2.1, 4.4))
    c.box("Wood", (-28.3, 5.1, 2.2), (0.2, 2.1, 4.4))
    c.box("StoneLight", (-28.25, 4, 9.2), (0.4, 3.6, 2.2))             # choir window above portal
    c.box("Dark", (-28.45, 4, 9.2), (0.25, 2.8, 1.7))
    cross(c, "Iron", -23.5, 4, 17.3, scale=0.8)

    # ---- Bell tower (two belfry tiers, tile dome, iron cross) ----
    tx, ty = -13, 3
    c.box("Stucco", (tx, ty, 8.5), (7.5, 7.5, 17))
    c.box("Stone", (tx, ty, 9.0), (8.2, 8.2, 0.5))
    c.box("Stone", (tx, ty, 16.9), (8.2, 8.2, 0.55))
    c.box("Stucco", (tx, ty, 20.2), (7.0, 7.0, 6.6))                   # belfry tier 1 (17..23.5)
    for off in (-1.7, 1.7):
        arch_panel(c, "Dark", "StoneLight", tx + off, ty - 3.6, "S", 1.5, 3.4, z_base=18.4)
        arch_panel(c, "Dark", "StoneLight", tx + off, ty + 3.6, "N", 1.5, 3.4, z_base=18.4)
        arch_panel(c, "Dark", "StoneLight", tx - 3.6, ty + off, "W", 1.5, 3.4, z_base=18.4)
        arch_panel(c, "Dark", "StoneLight", tx + 3.6, ty + off, "E", 1.5, 3.4, z_base=18.4)
        c.box("Bell", (tx + off, ty - 3.3, 20.3), (0.75, 0.5, 1.1))
        c.box("Bell", (tx + off, ty + 3.3, 20.3), (0.75, 0.5, 1.1))
    c.box("Stone", (tx, ty, 23.65), (7.9, 7.9, 0.6))                   # cornice
    c.box("Stucco", (tx, ty, 26.5), (6.0, 6.0, 5.4))                   # belfry tier 2 (23.8..29.2)
    arch_panel(c, "Dark", "StoneLight", tx, ty - 3.1, "S", 1.9, 3.2, z_base=24.8)
    arch_panel(c, "Dark", "StoneLight", tx, ty + 3.1, "N", 1.9, 3.2, z_base=24.8)
    arch_panel(c, "Dark", "StoneLight", tx - 3.1, ty, "W", 1.9, 3.2, z_base=24.8)
    arch_panel(c, "Dark", "StoneLight", tx + 3.1, ty, "E", 1.9, 3.2, z_base=24.8)
    c.box("Bell", (tx, ty - 2.8, 26.8), (0.85, 0.5, 1.25))
    c.box("Stone", (tx, ty, 29.35), (6.8, 6.8, 0.5))                   # cornice
    c.cyl("StoneLight", (tx, ty, 30.1), 3.3, 1.2, segments=12)         # dome drum
    c.dome("DomeTile", (tx, ty, 30.5), (3.6, 3.6, 3.1))                # tile dome
    c.cyl("StoneLight", (tx, ty, 33.9), 0.95, 1.5, segments=10)        # lantern
    c.dome("DomeTile", (tx, ty, 34.7), (1.15, 1.15, 0.95))
    cross(c, "Iron", tx, ty, 37.2, scale=1.25)

    # ---- Sanctuary dome (east end) ----
    c.cyl("Stucco", (17, 7.5, 12.6), 3.3, 2.4, segments=12)
    c.dome("DomeTile", (17, 7.5, 13.8), (3.5, 3.5, 2.7))
    c.cyl("StoneLight", (17, 7.5, 16.9), 0.7, 1.3, segments=8)
    c.dome("DomeTile", (17, 7.5, 17.6), (0.85, 0.85, 0.7))
    cross(c, "Iron", 17, 7.5, 19.3, scale=0.7)

    # ---- Convent wing (south bar) ----
    c.box("StuccoDark", (-2, -9.5, 4.0), (38, 12, 8))                  # X -21..17, Y -15.5..-3.5
    c.box("RoofTile", (-2, -9.5, 8.25), (38.8, 12.8, 0.5))             # flat tile slab roof
    c.box("StoneLight", (-2, -15.7, 8.7), (38.6, 0.45, 0.9))           # parapets
    c.box("StoneLight", (-2, -3.3, 8.7), (38.6, 0.45, 0.9))
    c.box("StoneLight", (-21.2, -9.5, 8.7), (0.45, 12.6, 0.9))
    for wx in (-16, -9, -2, 5, 12):                                    # upper windows + balconies
        c.box("Dark", (wx, -15.65, 5.7), (1.5, 0.25, 2.2))
        c.box("Stone", (wx, -15.7, 7.0), (2.0, 0.35, 0.4))
        c.box("StoneLight", (wx, -16.1, 4.45), (2.3, 0.9, 0.18))
    for wx in (-14, -6, 2):                                            # ground windows
        c.box("Dark", (wx, -15.65, 2.1), (1.3, 0.25, 1.9))
        c.box("Stone", (wx, -15.7, 3.2), (1.8, 0.35, 0.35))
    arch_panel(c, "Dark", "Stone", 13, -15.65, "S", 2.6, 3.0)
    c.box("Wood", (13, -15.8, 1.5), (2.2, 0.2, 3.0))

    # ---- Atrio steps (south + west fronts) ----
    c.box("Stone", (-2, -16.9, 0.28), (54, 2.6, 0.55))
    c.box("StoneLight", (-2, -18.4, 0.14), (54, 1.4, 0.28))
    c.box("Stone", (-29.3, 0, 0.28), (2.2, 24, 0.55))
    c.box("Stone", (-21, -2.2, 0.2), (16, 2.8, 0.4))                   # court between nave and convent

    objs = c.build(mats, "Cruz")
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
    faces = sum(len(o.data.polygons) for o in mesh_objs)
    print(f"[CRUZ] exported {OUT_GLB} ({size:,} bytes, {len(mesh_objs)} meshes, ~{faces} faces)")


build()
