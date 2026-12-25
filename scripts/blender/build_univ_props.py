#!/usr/bin/env python3
"""Build urban furniture props for Av. Universidad × Ezequiel Montes Vertical Slice.

Exports (glTF 2.0 Y-up, bottom minY = 0.000):
  - public/models/univ_lamp.glb     (Colonial twin-arm curved lamppost, ~6.2m, Anexo 9 p. 200)
  - public/models/univ_bench.glb    (Linear-park bench, 1.85m wide, cast iron + hardwood slats)
  - public/models/univ_bollard.glb  (Querétaro riverside concrete bollard, 0.85m, Inclusiones 2021)

Run headless:
  /Applications/Blender.app/Contents/MacOS/Blender --background --python scripts/blender/build_univ_props.py
"""
from __future__ import annotations

import math
import os
from pathlib import Path

import bmesh
import bpy
from mathutils import Matrix, Vector

ROOT = Path(__file__).resolve().parents[2]
TEX_DIR = ROOT / "refs" / "pbr_kit" / "blender_512"
OUT_DIR = ROOT / "public" / "models"
PREVIEW_DIR = ROOT / "refs" / "avenida_universidad" / "blender_previews"


def reset_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


def load_packed_image(path: Path, colorspace: str = "sRGB") -> bpy.types.Image:
    img = bpy.data.images.load(str(path), check_existing=True)
    img.colorspace_settings.name = colorspace
    try:
        img.pack()
    except RuntimeError:
        pass
    return img


def make_metal_material(
    name: str,
    color: tuple[float, float, float] = (0.08, 0.095, 0.105),
    metallic: float = 0.86,
    roughness: float = 0.36,
) -> bpy.types.Material:
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (*color, 1.0)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    return mat


def make_emissive_glass_material(name: str) -> bpy.types.Material:
    """Warm frosted lamp glass so slice-builder can toggle glow smoothly Day/Sunset/Night."""
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (1.0, 0.90, 0.68, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.18
    bsdf.inputs["Metallic"].default_value = 0.0
    if "Emission Color" in bsdf.inputs:
        bsdf.inputs["Emission Color"].default_value = (1.0, 0.72, 0.30, 1.0)
        bsdf.inputs["Emission Strength"].default_value = 1.6
    return mat


def make_textured_material(
    name: str,
    img_path: Path,
    roughness: float = 0.65,
    metallic: float = 0.0,
) -> bpy.types.Material:
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic

    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = load_packed_image(img_path, "sRGB")
    tex.extension = "REPEAT"

    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return mat


def add_lathe(
    bm: bmesh.types.BMesh,
    uv_layer,
    profile: list[tuple[float, float]],
    segs: int = 16,
    flute_count: int = 0,
    flute_amp: float = 0.0,
    flute_z_range: tuple[float, float] = (0.0, 0.0),
    z_max_uv: float = 1.0,
    center: Vector = Vector((0.0, 0.0, 0.0)),
    smooth: bool = True,
    cap_bottom: bool = True,
    cap_top: bool = True,
) -> None:
    """Revolve (radius, z) profile around Z axis with optional vertical fluting."""
    rings: list[list[bmesh.types.BMVert]] = []
    for r_base, z in profile:
        ring = []
        in_flute = flute_count > 0 and flute_z_range[0] <= z <= flute_z_range[1]
        for j in range(segs):
            ang = 2.0 * math.pi * (j / segs)
            r = r_base
            if in_flute:
                # Smooth fade near top & bottom of fluted band
                zf0, zf1 = flute_z_range
                edge = min(z - zf0, zf1 - z) / max((zf1 - zf0) * 0.16, 0.01)
                fade = min(1.0, max(0.0, edge))
                r -= flute_amp * fade * (0.5 + 0.5 * math.cos(flute_count * ang))
            ring.append(bm.verts.new(center + Vector((math.cos(ang) * r, math.sin(ang) * r, z))))
        rings.append(ring)

    for i in range(len(rings) - 1):
        v0 = profile[i][1] / max(z_max_uv, 1e-4)
        v1 = profile[i + 1][1] / max(z_max_uv, 1e-4)
        r0, r1 = rings[i], rings[i + 1]
        for j in range(segs):
            jn = (j + 1) % segs
            u0, u1 = j / segs, (j + 1) / segs
            f = bm.faces.new((r0[j], r0[jn], r1[jn], r1[j]))
            f.smooth = smooth
            for loop, uv in zip(f.loops, ((u0, v0), (u1, v0), (u1, v1), (u0, v1))):
                loop[uv_layer].uv = uv

    if cap_bottom and profile[0][0] > 1e-4:
        bc = bm.verts.new(center + Vector((0.0, 0.0, profile[0][1])))
        for j in range(segs):
            jn = (j + 1) % segs
            f = bm.faces.new((rings[0][jn], rings[0][j], bc))
            f.smooth = False
            for loop in f.loops:
                loop[uv_layer].uv = (0.5, 0.0)

    if cap_top and profile[-1][0] > 1e-4:
        tc = bm.verts.new(center + Vector((0.0, 0.0, profile[-1][1])))
        for j in range(segs):
            jn = (j + 1) % segs
            f = bm.faces.new((rings[-1][j], rings[-1][jn], tc))
            f.smooth = smooth
            for loop in f.loops:
                loop[uv_layer].uv = (0.5, 1.0)


def eval_bezier(pts: list[Vector], t: float) -> Vector:
    w = [p.copy() for p in pts]
    while len(w) > 1:
        w = [w[i].lerp(w[i + 1], t) for i in range(len(w) - 1)]
    return w[0]


def add_pipe(
    bm: bmesh.types.BMesh,
    pts: list[Vector],
    radius: float | list[float],
    segs_len: int = 20,
    segs_rad: int = 8,
    cap_ends: bool = True,
) -> None:
    samples = [eval_bezier(pts, i / segs_len) for i in range(segs_len + 1)]
    tans = []
    for i in range(segs_len + 1):
        if i == 0:
            tans.append((samples[1] - samples[0]).normalized())
        elif i == segs_len:
            tans.append((samples[-1] - samples[-2]).normalized())
        else:
            tans.append((samples[i + 1] - samples[i - 1]).normalized())
    ref = Vector((0.0, 1.0, 0.0)) if abs(tans[0].y) < 0.8 else Vector((1.0, 0.0, 0.0))
    n = (ref - tans[0] * ref.dot(tans[0])).normalized()

    rings = []
    for i in range(segs_len + 1):
        ut = i / segs_len
        if i > 0:
            q = tans[i - 1].rotation_difference(tans[i])
            n = (q @ n).normalized()
            n = (n - tans[i] * n.dot(tans[i])).normalized()
        b = tans[i].cross(n).normalized()
        if isinstance(radius, list):
            rf = ut * (len(radius) - 1)
            ri = min(int(rf), len(radius) - 2)
            r = radius[ri] * (1.0 - (rf - ri)) + radius[ri + 1] * (rf - ri)
        else:
            r = radius
        rings.append([
            bm.verts.new(samples[i] + (n * math.cos(2 * math.pi * j / segs_rad) + b * math.sin(2 * math.pi * j / segs_rad)) * r)
            for j in range(segs_rad)
        ])

    for i in range(segs_len):
        for j in range(segs_rad):
            jn = (j + 1) % segs_rad
            f = bm.faces.new((rings[i][j], rings[i][jn], rings[i + 1][jn], rings[i + 1][j]))
            f.smooth = True

    if cap_ends:
        for ring, flip in ((rings[0], True), (rings[-1], False)):
            c = sum((v.co for v in ring), Vector((0, 0, 0))) / len(ring)
            cv = bm.verts.new(c)
            for j in range(segs_rad):
                jn = (j + 1) % segs_rad
                bm.faces.new((ring[jn], ring[j], cv) if flip else (ring[j], ring[jn], cv))


def add_extruded_strip(
    bm: bmesh.types.BMesh,
    pts_xz: list[tuple[float, float]],
    y_center: float,
    thickness_y: float,
    half_width: float,
) -> None:
    """Create a sculpted cast-iron flat bar following a 2D curve in the (y, z) plane (extruded in X)."""
    # Actually place frame in YZ plane (bench depth = Y, height = Z) extruded along X width
    hy = thickness_y * 0.5
    front_l, front_r, back_l, back_r = [], [], [], []
    n = len(pts_xz)
    for i, (py, pz) in enumerate(pts_xz):
        if i == 0:
            dy, dz = pts_xz[1][0] - py, pts_xz[1][1] - pz
        elif i == n - 1:
            dy, dz = py - pts_xz[-2][0], pz - pts_xz[-2][1]
        else:
            dy, dz = pts_xz[i + 1][0] - pts_xz[i - 1][0], pts_xz[i + 1][1] - pts_xz[i - 1][1]
        ln = max(math.hypot(dy, dz), 1e-6)
        ny, nz = -dz / ln, dy / ln
        p_out = (py + ny * half_width, pz + nz * half_width)
        p_in = (py - ny * half_width, pz - nz * half_width)
        front_l.append(bm.verts.new((y_center - hy, p_out[0], p_out[1])))
        front_r.append(bm.verts.new((y_center + hy, p_out[0], p_out[1])))
        back_l.append(bm.verts.new((y_center - hy, p_in[0], p_in[1])))
        back_r.append(bm.verts.new((y_center + hy, p_in[0], p_in[1])))

    for i in range(n - 1):
        for quad in (
            (front_l[i], front_r[i], front_r[i + 1], front_l[i + 1]),
            (back_r[i], back_l[i], back_l[i + 1], back_r[i + 1]),
            (back_l[i], front_l[i], front_l[i + 1], back_l[i + 1]),
            (front_r[i], back_r[i], back_r[i + 1], front_r[i + 1]),
        ):
            f = bm.faces.new(quad)
            f.smooth = True

    bm.faces.new((back_l[0], back_r[0], front_r[0], front_l[0]))
    bm.faces.new((front_l[-1], front_r[-1], back_r[-1], back_l[-1]))


def make_obj_from_bm(name: str, bm: bmesh.types.BMesh, mat: bpy.types.Material, auto_smooth_angle: float | None = None) -> bpy.types.Object:
    mesh = bpy.data.meshes.new(name)
    bm.normal_update()
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.data.materials.append(mat)
    bpy.context.collection.objects.link(obj)
    return obj


def shift_min_z_zero(objs: list[bpy.types.Object]) -> None:
    """Shift raw mesh vertices so lowest vertex is strictly z=0.0000 (glTF minY=0.0000)."""
    bpy.context.view_layer.update()
    min_z = min(
        (o.matrix_world @ v.co).z
        for o in objs
        for v in o.data.vertices
    )
    for o in objs:
        for v in o.data.vertices:
            v.co.z -= min_z
        o.data.update()
        o.location.z = 0.0
    bpy.context.view_layer.update()


def build_lamp() -> list[bpy.types.Object]:
    """Colonial curved twin-arm lamppost matching Anexo 9 p. 200 (~6.22m tall)."""
    reset_scene()
    iron_mat = make_metal_material("LampIronMat", color=(0.075, 0.088, 0.095), metallic=0.84, roughness=0.38)
    glass_mat = make_emissive_glass_material("LampGlassEmissive")

    bm_iron = bmesh.new()
    uv_i = bm_iron.loops.layers.uv.new("UVMap")

    # Stepped fluted colonial pedestal base + tapered cast-iron shaft + top finial spire
    pole_profile = [
        (0.24, 0.00),
        (0.24, 0.09),
        (0.21, 0.13),
        (0.19, 0.22),
        (0.21, 0.26),
        (0.165, 0.32),
        (0.155, 0.42),
        (0.140, 0.86),
        (0.125, 0.96),
        (0.150, 1.02),
        (0.115, 1.10),
        (0.085, 1.18),
        (0.074, 2.25),
        (0.092, 2.30),
        (0.092, 2.36),
        (0.068, 2.41),
        (0.058, 3.85),
        (0.076, 3.90),
        (0.056, 3.96),
        (0.050, 5.10),
        (0.082, 5.16),
        (0.062, 5.26),
        (0.044, 5.42),
        (0.062, 5.48),
        (0.032, 5.58),
        (0.012, 5.82),
        (0.000, 5.92),
    ]
    add_lathe(
        bm_iron, uv_i, pole_profile,
        segs=18,
        flute_count=12, flute_amp=0.013, flute_z_range=(0.35, 0.92),
        z_max_uv=5.92, smooth=True, cap_bottom=True, cap_top=False,
    )

    bm_glass = bmesh.new()
    uv_g = bm_glass.loops.layers.uv.new("UVMap")

    # Symmetric arched swan-neck arms + ornamental S-scroll brackets + bell luminaires
    for side in (-1.0, 1.0):
        # Upper arching arm rising gracefully from y=4.78 to peak y=6.22, curving down to x=±1.02, y=5.54
        arm_pts = [
            Vector((side * 0.04, 0.0, 4.72)),
            Vector((side * 0.24, 0.0, 6.26)),
            Vector((side * 0.86, 0.0, 6.46)),
            Vector((side * 1.02, 0.0, 5.54)),
        ]
        add_pipe(bm_iron, arm_pts, radius=[0.034, 0.028, 0.024, 0.020], segs_len=20, segs_rad=8)

        # Lower decorative S-scroll bracket curling neatly from shaft to meet underside of arched arm
        scroll_pts = [
            Vector((side * 0.048, 0.0, 4.30)),
            Vector((side * 0.30, 0.0, 4.46)),
            Vector((side * 0.10, 0.0, 5.10)),
            Vector((side * 0.28, 0.0, 5.76)),
        ]
        add_pipe(bm_iron, scroll_pts, radius=0.015, segs_len=16, segs_rad=6)

        # Tiny decorative curl ring nested inside the bracket
        curl_pts = [
            Vector((side * 0.14, 0.0, 4.78)),
            Vector((side * 0.27, 0.0, 4.86)),
            Vector((side * 0.25, 0.0, 5.06)),
            Vector((side * 0.13, 0.0, 4.98)),
        ]
        add_pipe(bm_iron, curl_pts, radius=0.011, segs_len=12, segs_rad=6)

        # Bell / acorn luminaire hanging at arm tip
        lx = side * 1.02
        bell_profile = [
            (0.038, 5.58),
            (0.048, 5.50),
            (0.070, 5.44),
            (0.165, 5.33),
            (0.225, 5.25),
            (0.235, 5.22),
            (0.205, 5.21),
            (0.185, 5.24),
        ]
        add_lathe(
            bm_iron, uv_i, bell_profile,
            segs=16, z_max_uv=5.6,
            center=Vector((lx, 0.0, 0.0)), smooth=True, cap_bottom=False, cap_top=True,
        )

        # Frosted warm teardrop glass luminaire bulb
        bulb_profile = [
            (0.000, 4.94),
            (0.042, 4.98),
            (0.105, 5.05),
            (0.135, 5.14),
            (0.140, 5.22),
            (0.105, 5.26),
        ]
        add_lathe(
            bm_glass, uv_g, bulb_profile,
            segs=14, z_max_uv=5.3,
            center=Vector((lx, 0.0, 0.0)), smooth=True, cap_bottom=False, cap_top=True,
        )

        # Small bronze bottom finial cap under bulb
        fin_profile = [
            (0.000, 4.88),
            (0.018, 4.92),
            (0.032, 4.95),
        ]
        add_lathe(bm_iron, uv_i, fin_profile, segs=10, center=Vector((lx, 0.0, 0.0)), cap_bottom=False, cap_top=True)

    objs = [
        make_obj_from_bm("LampIron", bm_iron, iron_mat),
        make_obj_from_bm("LampGlass", bm_glass, glass_mat),
    ]
    shift_min_z_zero(objs)
    return objs


def add_beveled_slat(
    bm: bmesh.types.BMesh,
    uv_layer,
    width: float,
    depth: float,
    thickness: float,
    center: Vector,
    rot_x: float,
    v_offset: float = 0.0,
) -> None:
    """Create a subtly beveled hardwood plank with clean wood-grain UVs along X."""
    temp = bmesh.new()
    bmesh.ops.create_cube(temp, size=1.0, matrix=Matrix.Diagonal((width, depth, thickness, 1.0)))
    bmesh.ops.bevel(
        temp,
        geom=list(temp.edges),
        offset=0.008,
        segments=2,
        profile=0.5,
        affect="EDGES",
        clamp_overlap=True,
    )
    xform = Matrix.Translation(center) @ Matrix.Rotation(rot_x, 4, "X")
    vmap = {}
    for v in temp.verts:
        vmap[v] = bm.verts.new(xform @ v.co)
    for f in temp.faces:
        nf = bm.faces.new([vmap[v] for v in f.verts])
        nf.smooth = True
        for loop, ov in zip(nf.loops, f.verts):
            u = (ov.co.x / max(width, 1e-3)) + 0.5
            vcoord = ((ov.co.y + ov.co.z) / max(depth, 1e-3)) * 0.35 + v_offset
            loop[uv_layer].uv = (u, vcoord)
    temp.free()


def build_bench() -> list[bpy.types.Object]:
    """Linear-park bench (1.85m wide, cast-iron legs/armrests, beveled hardwood slats)."""
    reset_scene()
    iron_mat = make_metal_material("BenchIronMat", color=(0.085, 0.095, 0.105), metallic=0.82, roughness=0.42)
    wood_mat = make_textured_material("BenchWoodMat", TEX_DIR / "bench_wood_512.jpg", roughness=0.65, metallic=0.0)

    bm_iron = bmesh.new()
    # Front faces Blender +Y (exports glTF -Z!)
    # Sculpted profile in (Y, Z) plane
    leg_back_curve = [
        (-0.27, 0.00),
        (-0.22, 0.14),
        (-0.14, 0.34),
        (-0.15, 0.42),
        (-0.22, 0.58),
        (-0.30, 0.85),
    ]
    leg_front_curve = [
        (0.24, 0.00),
        (0.23, 0.18),
        (0.25, 0.36),
        (0.26, 0.42),
        (0.06, 0.41),
        (-0.15, 0.40),
    ]
    # Armrest sweeping from backrest to front leg curl (only on left & right ends)
    arm_curve = [
        (-0.23, 0.62),
        (-0.08, 0.62),
        (0.14, 0.61),
        (0.25, 0.58),
        (0.26, 0.46),
        (0.24, 0.41),
    ]
    # Curved foot pads resting cleanly at Z=0
    for sx in (-0.84, 0.0, 0.84):
        thick = 0.042 if sx != 0.0 else 0.032
        add_extruded_strip(bm_iron, leg_back_curve, sx, thick, 0.022)
        add_extruded_strip(bm_iron, leg_front_curve, sx, thick, 0.022)
        if sx != 0.0:
            add_extruded_strip(bm_iron, arm_curve, sx, 0.038, 0.017)
        # Small foot pads at front/back contact
        for fy in (-0.27, 0.24):
            bmesh.ops.create_cube(
                bm_iron, size=1.0,
                matrix=Matrix.Translation((sx, fy, 0.010)) @ Matrix.Diagonal((0.068, 0.075, 0.020, 1.0)),
            )

    # Diagonal stiffening brace underneath
    add_pipe(bm_iron, [Vector((-0.82, -0.14, 0.26)), Vector((0.0, -0.14, 0.26)), Vector((0.82, -0.14, 0.26))], radius=0.013, segs_len=2, segs_rad=6)

    bm_wood = bmesh.new()
    uv_w = bm_wood.loops.layers.uv.new("UVMap")
    # 4 contoured seat slats (slight ergonomic dip toward rear)
    seat_slats = [
        (0.215, 0.445, -0.06, 0.085, 0.05),
        (0.110, 0.435, -0.02, 0.085, 0.22),
        (0.005, 0.427,  0.03, 0.085, 0.41),
        (-0.100, 0.425, 0.09, 0.085, 0.63),
    ]
    for sy, sz, rx, sdepth, voff in seat_slats:
        add_beveled_slat(bm_wood, uv_w, width=1.85, depth=sdepth, thickness=0.032, center=Vector((0.0, sy, sz)), rot_x=rx, v_offset=voff)

    # 3 backrest slats resting cleanly IN FRONT OF (+Y) the cast-iron backrest straps
    back_slats = [
        (-0.158, 0.545, math.radians(-70.0), 0.092, 0.14),
        (-0.200, 0.665, math.radians(-72.0), 0.092, 0.37),
        (-0.244, 0.790, math.radians(-74.0), 0.100, 0.58),
    ]
    for sy, sz, rx, sdepth, voff in back_slats:
        add_beveled_slat(bm_wood, uv_w, width=1.85, depth=sdepth, thickness=0.032, center=Vector((0.0, sy, sz)), rot_x=rx, v_offset=voff)

    objs = [
        make_obj_from_bm("BenchIron", bm_iron, iron_mat),
        make_obj_from_bm("BenchWood", bm_wood, wood_mat),
    ]
    shift_min_z_zero(objs)
    return objs


def build_bollard() -> list[bpy.types.Object]:
    """Querétaro riverside architectural concrete bollard (0.85m, Imagen 2 Inclusiones 2021)."""
    reset_scene()
    conc_mat = make_textured_material("BollardConcreteMat", TEX_DIR / "bollard_concrete_256.jpg", roughness=0.82, metallic=0.0)

    bm = bmesh.new()
    uv_l = bm.loops.layers.uv.new("UVMap")

    # Chunky pale grey chamfered cylinder with base plinth reveal + beveled rounded dome cap
    # Sharp edge-ring split on recessed groove steps prevents smooth-normal banding
    profile = [
        (0.186, 0.000),
        (0.186, 0.044),
        (0.165, 0.060),
        (0.168, 0.068),
        (0.172, 0.078),
        (0.168, 0.630),
        (0.150, 0.644),
        (0.150, 0.668),
        (0.168, 0.682),
        (0.167, 0.752),
        (0.156, 0.785),
        (0.132, 0.812),
        (0.095, 0.834),
        (0.048, 0.846),
        (0.000, 0.850),
    ]
    add_lathe(bm, uv_l, profile, segs=24, z_max_uv=0.850, smooth=True, cap_bottom=True, cap_top=False)
    # Mark groove rim edges sharp so cylinder wall stays cleanly cylindrical
    bmesh.ops.split_edges(
        bm,
        edges=[
            e for e in bm.edges
            if abs(e.verts[0].co.z - e.verts[1].co.z) < 0.002
            and any(abs(e.verts[0].co.z - rz) < 0.003 for rz in (0.044, 0.060, 0.078, 0.630, 0.644, 0.668, 0.682))
        ],
    )

    objs = [make_obj_from_bm("RiversideBollard", bm, conc_mat)]
    shift_min_z_zero(objs)
    return objs


def export_glb(objs: list[bpy.types.Object], out_path: Path) -> None:
    bpy.ops.object.select_all(action="DESELECT")
    tris = 0
    for o in objs:
        o.select_set(True)
        o.data.calc_loop_triangles()
        tris += len(o.data.loop_triangles)
    bpy.context.view_layer.objects.active = objs[0]

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=str(out_path),
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=True,
        export_materials="EXPORT",
        export_texcoords=True,
        export_normals=True,
        export_image_format="AUTO",
    )

    bpy.context.view_layer.update()
    pts = [o.matrix_world @ Vector(c) for o in objs for c in o.bound_box]
    xs, ys, zs = [p.x for p in pts], [p.y for p in pts], [p.z for p in pts]
    dim_gltf = (max(xs) - min(xs), max(zs) - min(zs), max(ys) - min(ys))
    size_b = out_path.stat().st_size
    print(
        f"[EXPORT] {out_path.name}: {size_b:,d} bytes ({size_b/1024:.1f} KB), "
        f"{tris:,d} tris, glTF minY={min(zs):.4f}, maxY={max(zs):.3f}, "
        f"bbox(WxHxD)=({dim_gltf[0]:.2f} x {dim_gltf[1]:.2f} x {dim_gltf[2]:.2f} m)"
    )


def render_preview(fname: str, cam_pos: tuple[float, float, float], target: tuple[float, float, float], dusk: bool = False) -> None:
    PREVIEW_DIR.mkdir(parents=True, exist_ok=True)
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE_NEXT"
    scene.render.resolution_x = 800
    scene.render.resolution_y = 600
    scene.render.image_settings.file_format = "PNG"
    scene.eevee.taa_render_samples = 16
    scene.view_settings.view_transform = "Standard"

    world = bpy.data.worlds.new("PreviewWorld")
    scene.world = world
    world.use_nodes = True
    wnt = world.node_tree
    wnt.nodes.clear()
    wout = wnt.nodes.new("ShaderNodeOutputWorld")
    bg = wnt.nodes.new("ShaderNodeBackground")
    bg.inputs["Strength"].default_value = 0.65 if dusk else 1.1
    bg.inputs["Color"].default_value = (0.20, 0.22, 0.36, 1.0) if dusk else (0.58, 0.72, 0.88, 1.0)
    wnt.links.new(bg.outputs["Background"], wout.inputs["Surface"])

    for name, rot, col, energy in (
        ("KeySun", (math.radians(48), 0.0, math.radians(130)), (1.0, 0.82, 0.64) if dusk else (1.0, 0.96, 0.89), 2.4 if dusk else 3.2),
        ("FillSun", (math.radians(60), 0.0, math.radians(-50)), (0.55, 0.65, 0.95), 0.9),
    ):
        ld = bpy.data.lights.new(name, type="SUN")
        ld.color = col
        ld.energy = energy
        lo = bpy.data.objects.new(name, ld)
        lo.rotation_euler = rot
        bpy.context.collection.objects.link(lo)

    bpy.ops.mesh.primitive_circle_add(vertices=32, radius=8.0, fill_type="NGON", location=(0.0, 0.0, 0.0))
    gnd = bpy.context.active_object
    gm = bpy.data.materials.new("PreviewGround")
    gm.use_nodes = True
    gm.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.48, 0.46, 0.42, 1.0)
    gm.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.9
    gnd.data.materials.append(gm)

    cd = bpy.data.cameras.new("Cam")
    cd.lens = 38.0
    co = bpy.data.objects.new("Cam", cd)
    bpy.context.collection.objects.link(co)
    co.location = Vector(cam_pos)
    co.rotation_euler = (Vector(target) - Vector(cam_pos)).to_track_quat("-Z", "Y").to_euler()
    scene.camera = co

    out = PREVIEW_DIR / fname
    scene.render.filepath = str(out)
    bpy.ops.render.render(write_still=True)
    print(f"[PREVIEW] Saved {out.name} ({out.stat().st_size:,d} bytes)")


def main() -> None:
    skip_renders = os.environ.get("SKIP_RENDERS") == "1"

    lamp_objs = build_lamp()
    export_glb(lamp_objs, OUT_DIR / "univ_lamp.glb")
    if not skip_renders:
        render_preview("univ_lamp.png", (7.4, -8.8, 3.2), (0.0, 0.0, 3.15), dusk=True)

    bench_objs = build_bench()
    export_glb(bench_objs, OUT_DIR / "univ_bench.glb")
    if not skip_renders:
        render_preview("univ_bench.png", (2.15, 2.35, 1.35), (0.0, -0.05, 0.42), dusk=False)

    bollard_objs = build_bollard()
    export_glb(bollard_objs, OUT_DIR / "univ_bollard.glb")
    if not skip_renders:
        render_preview("univ_bollard.png", (1.25, -1.25, 0.85), (0.0, 0.0, 0.42), dusk=False)


if __name__ == "__main__":
    main()
