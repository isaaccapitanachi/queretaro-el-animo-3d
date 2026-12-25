#!/usr/bin/env python3
"""Build mid-poly stylized trees for Av. Universidad × Ezequiel Montes Vertical Slice.

Exports (glTF 2.0 Y-up, bottom minY = 0.000, embedded 512px/256px textures):
  - public/models/univ_tree_willow.glb     (Sabino / Sauce llorón)
  - public/models/univ_tree_laurel.glb     (Laurel de la India / Ficus)
  - public/models/univ_tree_jacaranda.glb  (Jacaranda en flor)

Precondition: run `/opt/anaconda3/bin/python3 scripts/blender/build_univ_textures.py` first.
Run headless:
  /Applications/Blender.app/Contents/MacOS/Blender --background --python scripts/blender/build_univ_trees.py
"""
from __future__ import annotations

import math
import os
import random
from pathlib import Path

import bmesh
import bpy
from mathutils import Matrix, Quaternion, Vector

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


def make_bark_material(name: str, diff_path: Path, norm_path: Path) -> bpy.types.Material:
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Roughness"].default_value = 0.88
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = 0.25

    tex_d = nt.nodes.new("ShaderNodeTexImage")
    tex_d.image = load_packed_image(diff_path, "sRGB")
    tex_d.extension = "REPEAT"

    tex_n = nt.nodes.new("ShaderNodeTexImage")
    tex_n.image = load_packed_image(norm_path, "Non-Color")
    tex_n.extension = "REPEAT"

    nmap = nt.nodes.new("ShaderNodeNormalMap")
    nmap.inputs["Strength"].default_value = 0.85

    nt.links.new(tex_d.outputs["Color"], bsdf.inputs["Base Color"])
    nt.links.new(tex_n.outputs["Color"], nmap.inputs["Color"])
    nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return mat


def make_leaf_material(name: str, png_path: Path, roughness: float = 0.72) -> bpy.types.Material:
    """Alpha-cutout foliage material exporting clean MASK + DoubleSide + ClampToEdge."""
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    mat.use_backface_culling = False
    if hasattr(mat, "surface_render_method"):
        mat.surface_render_method = "DITHERED"
    if hasattr(mat, "blend_method"):
        mat.blend_method = "CLIP"
    if hasattr(mat, "alpha_threshold"):
        mat.alpha_threshold = 0.42

    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Roughness"].default_value = roughness
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = 0.18

    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = load_packed_image(png_path, "sRGB")
    tex.extension = "EXTEND"

    # Explicit GREATER_THAN threshold guides glTF exporter to alphaMode: "MASK"
    thresh = nt.nodes.new("ShaderNodeMath")
    thresh.operation = "GREATER_THAN"
    thresh.inputs[1].default_value = 0.42

    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    nt.links.new(tex.outputs["Alpha"], thresh.inputs[0])
    nt.links.new(thresh.outputs["Value"], bsdf.inputs["Alpha"])
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return mat


def eval_bezier(pts: list[Vector], t: float) -> Vector:
    """De Casteljau evaluation for cubic or arbitrary Bezier control points."""
    work = [p.copy() for p in pts]
    while len(work) > 1:
        work = [work[i].lerp(work[i + 1], t) for i in range(len(work) - 1)]
    return work[0]


def add_tube(
    bm: bmesh.types.BMesh,
    uv_layer,
    pts: list[Vector],
    radii: list[float],
    segs_len: int,
    segs_rad: int,
    v_start: float,
    v_end: float,
    flare_lobes: int = 0,
    flare_amp: float = 0.0,
    flare_phase: float = 0.0,
    u_scale: float = 1.0,
    cap_end: bool = True,
) -> None:
    """Add a smooth tapered tubular branch with twist-free parallel transport frames."""
    samples = [eval_bezier(pts, i / segs_len) for i in range(segs_len + 1)]
    tangents: list[Vector] = []
    for i in range(segs_len + 1):
        if i == 0:
            t_vec = (samples[1] - samples[0]).normalized()
        elif i == segs_len:
            t_vec = (samples[-1] - samples[-2]).normalized()
        else:
            t_vec = (samples[i + 1] - samples[i - 1]).normalized()
        tangents.append(t_vec)

    # Initial reference normal perpendicular to first tangent
    t0 = tangents[0]
    ref = Vector((1.0, 0.0, 0.0)) if abs(t0.x) < 0.8 else Vector((0.0, 1.0, 0.0))
    n = (ref - t0 * ref.dot(t0)).normalized()

    rings: list[list[bmesh.types.BMVert]] = []
    for i in range(segs_len + 1):
        u_t = i / segs_len
        if i > 0:
            q = tangents[i - 1].rotation_difference(tangents[i])
            n = (q @ n).normalized()
            # Re-orthogonalize
            n = (n - tangents[i] * n.dot(tangents[i])).normalized()
        b = tangents[i].cross(n).normalized()

        # Interpolate radius list
        rf = u_t * (len(radii) - 1)
        ri = min(int(rf), len(radii) - 2)
        rt = rf - ri
        r_base = radii[ri] * (1.0 - rt) + radii[ri + 1] * rt

        ring = []
        for j in range(segs_rad):
            ang = 2.0 * math.pi * (j / segs_rad)
            r = r_base
            if flare_lobes > 0 and u_t < 0.24:
                ft = (1.0 - u_t / 0.24) ** 1.7
                r *= 1.0 + flare_amp * ft * (0.5 + 0.5 * math.cos(flare_lobes * ang + flare_phase))
            pos = samples[i] + (n * math.cos(ang) + b * math.sin(ang)) * r
            ring.append(bm.verts.new(pos))
        rings.append(ring)

    # Faces with continuous UV seam (last column duplicates via loop UV u=1.0)
    for i in range(segs_len):
        v0 = v_start + (v_end - v_start) * (i / segs_len)
        v1 = v_start + (v_end - v_start) * ((i + 1) / segs_len)
        r0 = rings[i]
        r1 = rings[i + 1]
        for j in range(segs_rad):
            jn = (j + 1) % segs_rad
            u0 = (j / segs_rad) * u_scale
            u1 = ((j + 1) / segs_rad) * u_scale
            face = bm.faces.new((r0[j], r0[jn], r1[jn], r1[j]))
            face.smooth = True
            uvs = ((u0, v0), (u1, v0), (u1, v1), (u0, v1))
            for loop, uv in zip(face.loops, uvs):
                loop[uv_layer].uv = uv

    if cap_end and len(rings[-1]) >= 3:
        tip = bm.verts.new(samples[-1] + tangents[-1] * (radii[-1] * 0.4))
        last = rings[-1]
        for j in range(segs_rad):
            jn = (j + 1) % segs_rad
            f = bm.faces.new((last[j], last[jn], tip))
            f.smooth = True
            for loop in f.loops:
                loop[uv_layer].uv = (0.5, v_end)


def finalize_mesh(
    name: str,
    bm: bmesh.types.BMesh,
    mat: bpy.types.Material,
    normal_centers: list[tuple[Vector, float]] | None = None,
    up_bias: float = 0.0,
) -> bpy.types.Object:
    mesh = bpy.data.meshes.new(name)
    bm.normal_update()
    bm.to_mesh(mesh)
    bm.free()

    for poly in mesh.polygons:
        poly.use_smooth = True

    if normal_centers is not None:
        # Soft stylized radial/hemisphere normals blended toward +Z (Blender up)
        vert_normals: list[Vector] = []
        for v in mesh.vertices:
            co = v.co
            best_c = normal_centers[0][0]
            best_score = 1e9
            for c, r in normal_centers:
                d = (co - c).length / max(r, 0.1)
                if d < best_score:
                    best_score = d
                    best_c = c
            n = co - best_c
            if n.length < 1e-4:
                n = Vector((0.0, 0.0, 1.0))
            else:
                n.normalize()
            n = (n * (1.0 - up_bias) + Vector((0.0, 0.0, 1.0)) * up_bias).normalized()
            vert_normals.append(n)
        mesh.normals_split_custom_set_from_vertices(vert_normals)

    obj = bpy.data.objects.new(name, mesh)
    obj.data.materials.append(mat)
    bpy.context.collection.objects.link(obj)
    return obj


def shift_objects_min_z_zero(objs: list[bpy.types.Object]) -> None:
    """Shift raw mesh vertices so lowest vertex is strictly z=0.0000 (glTF minY=0.0000)."""
    bpy.context.view_layer.update()
    min_z = min(
        (obj.matrix_world @ v.co).z
        for obj in objs
        for v in obj.data.vertices
    )
    for obj in objs:
        for v in obj.data.vertices:
            v.co.z -= min_z
        obj.data.update()
        obj.location.z = 0.0
    bpy.context.view_layer.update()


def add_willow_curtain(
    bm: bmesh.types.BMesh,
    uv_layer,
    origin: Vector,
    yaw: float,
    width: float,
    drop: float,
    billow: float,
    sway_out: float,
    segs_u: int = 3,
    segs_v: int = 4,
) -> None:
    """Create a gracefully arched hanging curtain strip for weeping willow fronds."""
    rot = Matrix.Rotation(yaw, 3, "Z")
    grid: list[list[bmesh.types.BMVert]] = []
    for iv in range(segs_v + 1):
        vt = iv / segs_v  # 0 at top attachment, 1 at bottom tip
        z = -drop * vt
        # Outward drape curve (steps gently out then hangs vertically with soft breeze flare)
        out = sway_out * math.sin(vt * math.pi * 0.65) + 0.14 * (vt ** 2.2)
        row = []
        for iu in range(segs_u + 1):
            ut = iu / segs_u  # 0..1 across width
            local_x = (ut - 0.5) * width
            # Gentle horizontal cylindrical bow so card reads full from side angles
            bow = billow * (1.0 - (2.0 * ut - 1.0) ** 2)
            # Slight downward droop on outer edges of the curtain
            edge_droop = -0.18 * width * ((2.0 * ut - 1.0) ** 2) * (1.0 - 0.4 * vt)
            local = Vector((local_x, out + bow, z + edge_droop))
            row.append(bm.verts.new(origin + rot @ local))
        grid.append(row)

    for iv in range(segs_v):
        v0 = 1.0 - (iv / segs_v)
        v1 = 1.0 - ((iv + 1) / segs_v)
        for iu in range(segs_u):
            u0 = iu / segs_u
            u1 = (iu + 1) / segs_u
            f = bm.faces.new((grid[iv][iu], grid[iv][iu + 1], grid[iv + 1][iu + 1], grid[iv + 1][iu]))
            f.smooth = True
            for loop, uv in zip(f.loops, ((u0, v0), (u1, v0), (u1, v1), (u0, v1))):
                loop[uv_layer].uv = uv


def add_cupped_leaf_card(
    bm: bmesh.types.BMesh,
    uv_layer,
    center: Vector,
    size: float,
    quat: Quaternion,
    cup: float = 0.22,
) -> None:
    """Create a 2x2 gently domed/cupped card quad to replace flat single billboards."""
    half = size * 0.5
    grid = []
    for iv in range(3):
        vt = iv / 2.0
        ly = (vt - 0.5) * size
        row = []
        for iu in range(3):
            ut = iu / 2.0
            lx = (ut - 0.5) * size
            r2 = ((ut - 0.5) * 2.0) ** 2 + ((vt - 0.5) * 2.0) ** 2
            lz = cup * half * (1.0 - 0.5 * r2)
            row.append(bm.verts.new(center + quat @ Vector((lx, ly, lz))))
        grid.append(row)

    for iv in range(2):
        for iu in range(2):
            u0, u1 = iu / 2.0, (iu + 1) / 2.0
            v0, v1 = iv / 2.0, (iv + 1) / 2.0
            f = bm.faces.new((grid[iv][iu], grid[iv][iu + 1], grid[iv + 1][iu + 1], grid[iv + 1][iu]))
            f.smooth = True
            for loop, uv in zip(f.loops, ((u0, v0), (u1, v0), (u1, v1), (u0, v1))):
                loop[uv_layer].uv = uv


def build_willow() -> list[bpy.types.Object]:
    """Sabino / Sauce llorón (~9.4m tall, encalado base, leaning over river Blender +Y -> glTF -Z)."""
    reset_scene()
    rng = random.Random(101)
    bark_mat = make_bark_material("WillowBarkMat", TEX_DIR / "bark_willow_encalado.jpg", TEX_DIR / "bark_normal_256.jpg")
    leaf_mat = make_leaf_material("WillowLeafMat", TEX_DIR / "leaf_willow_512.png", roughness=0.76)

    bm_wood = bmesh.new()
    uv_w = bm_wood.loops.layers.uv.new("UVMap")

    # Sweeping thick flared trunk leaning toward Blender +Y (glTF -Z, over the river!)
    trunk_pts = [
        Vector((0.0, 0.0, 0.0)),
        Vector((0.08, 0.25, 1.55)),
        Vector((-0.06, 0.72, 3.15)),
        Vector((0.04, 1.25, 4.60)),
    ]
    add_tube(
        bm_wood, uv_w, trunk_pts,
        radii=[0.46, 0.34, 0.27, 0.22],
        segs_len=14, segs_rad=12,
        v_start=0.0, v_end=0.98,  # v=0..0.26 covers bottom ~1.25m encalado!
        flare_lobes=6, flare_amp=0.38, flare_phase=0.4,
        u_scale=1.0, cap_end=True,
    )

    # 5 primary arching limbs spreading broadly, heavier grace leaning toward +Y
    limb_specs = [
        # (start_t, yaw_deg, reach_xy, apex_z, tip_z, r0)
        (0.88,  10.0, 3.6, 8.0, 5.4, 0.16),
        (0.84,  68.0, 3.3, 7.8, 5.2, 0.145),
        (0.82, -58.0, 3.4, 7.7, 5.3, 0.15),
        (0.76, 138.0, 3.0, 7.4, 5.0, 0.135),
        (0.78, -134.0, 3.1, 7.5, 5.1, 0.14),
    ]
    anchors: list[tuple[Vector, float, bool]] = []
    for start_t, yaw_deg, reach, apex_z, tip_z, r0 in limb_specs:
        base = eval_bezier(trunk_pts, start_t)
        ang = math.radians(yaw_deg)
        dx, dy = math.sin(ang), math.cos(ang)  # yaw=0 -> +Y (glTF -Z)
        p1 = base + Vector((dx * reach * 0.35, dy * reach * 0.35, (apex_z - base.z) * 0.78))
        p2 = base + Vector((dx * reach * 0.74, dy * reach * 0.74, apex_z - base.z))
        p3 = Vector((base.x + dx * reach, base.y + dy * reach, tip_z))
        lpts = [base, p1, p2, p3]
        add_tube(
            bm_wood, uv_w, lpts,
            radii=[r0, r0 * 0.72, r0 * 0.45, 0.04],
            segs_len=9, segs_rad=7,
            v_start=0.38, v_end=0.98,  # upper furrowed bark (no whitewash on limbs)
            u_scale=1.0, cap_end=True,
        )
        # Collect frond anchors along outer arch of primary limb
        for frac in (0.48, 0.70, 0.90, 1.0):
            ap = eval_bezier(lpts, frac)
            is_river_side = ap.y > 1.35
            anchors.append((ap, ang, is_river_side))

        # 3 secondary arched sub-branches per primary limb
        for side in (-1, 0, 1):
            sub_start = eval_bezier(lpts, 0.56 if side != 0 else 0.38)
            sub_ang = ang + math.radians(side * rng.uniform(28, 42) + rng.uniform(-8, 8))
            sdx, sdy = math.sin(sub_ang), math.cos(sub_ang)
            sreach = rng.uniform(1.5, 2.3) if side != 0 else rng.uniform(1.3, 1.9)
            sz_peak = sub_start.z + (rng.uniform(0.9, 1.6) if side == 0 else rng.uniform(0.4, 0.9))
            sz_tip = sz_peak - rng.uniform(0.6, 1.2)
            sp1 = sub_start + Vector((sdx * sreach * 0.45, sdy * sreach * 0.45, sz_peak - sub_start.z))
            sp2 = Vector((sub_start.x + sdx * sreach, sub_start.y + sdy * sreach, sz_tip))
            add_tube(
                bm_wood, uv_w, [sub_start, sp1, sp2],
                radii=[r0 * 0.48, r0 * 0.28, 0.025],
                segs_len=6, segs_rad=6,
                v_start=0.42, v_end=0.98,
                u_scale=1.0, cap_end=True,
            )
            anchors.append((sp1, sub_ang, sp1.y > 1.35))
            anchors.append((sp2, sub_ang, sp2.y > 1.35))

    # Central upper crown leader limbs so top silhouette reaches ~9.4m gracefully
    top_base = eval_bezier(trunk_pts, 0.98)
    for k in range(3):
        ang = math.radians(k * 120.0 + 18.0)
        dx, dy = math.sin(ang), math.cos(ang)
        p1 = top_base + Vector((dx * 0.85, dy * 0.85, 2.35))
        p2 = top_base + Vector((dx * 1.95, dy * 1.95, 3.65))
        p3 = top_base + Vector((dx * 2.75, dy * 2.75, 3.05))
        add_tube(
            bm_wood, uv_w, [top_base, p1, p2, p3],
            radii=[0.125, 0.09, 0.055, 0.028],
            segs_len=7, segs_rad=6,
            v_start=0.40, v_end=0.98,
            cap_end=True,
        )
        anchors.append((p1, ang, p1.y > 1.35))
        anchors.append((p2, ang, p2.y > 1.35))
        anchors.append((p3, ang, p3.y > 1.35))

    bm_leaf = bmesh.new()
    uv_l = bm_leaf.loops.layers.uv.new("UVMap")

    # Hanging arched weeping curtains around every anchor
    for ap, yaw, is_river in anchors:
        n_curt = 2 if ap.z > 6.4 else 1
        for ci in range(n_curt):
            # Face outward + slight cross-curtain so silhouette stays rich from 360 deg
            cyaw = yaw + (0.0 if ci == 0 else rng.uniform(1.15, 1.85) * rng.choice((-1, 1)))
            cyaw += rng.uniform(-0.32, 0.32)
            # Lower graceful weeping curtains on the riverside (+Y Blender / -Z glTF)
            max_drop = min(ap.z - (1.85 if is_river else 2.65), 4.25)
            drop = rng.uniform(2.55, max(2.75, max_drop))
            width = rng.uniform(1.75, 2.45)
            jitter = Vector((rng.uniform(-0.32, 0.32), rng.uniform(-0.32, 0.32), rng.uniform(-0.22, 0.24)))
            add_willow_curtain(
                bm_leaf, uv_l,
                origin=ap + jitter,
                yaw=cyaw,
                width=width,
                drop=drop,
                billow=rng.uniform(0.32, 0.56),
                sway_out=rng.uniform(0.28, 0.52),
                segs_u=2, segs_v=3,
            )

    # Extra staggered upper dome drapes so aerial & shoulder silhouettes stay lush & irregular
    crown_center = Vector((0.0, 1.25, 7.65))
    for k in range(16):
        ang = 2.0 * math.pi * (k / 16.0) + rng.uniform(-0.22, 0.22)
        rad = rng.uniform(0.50, 2.65)
        z_top = 8.95 - (rad ** 1.18) * 0.42 + rng.uniform(-0.38, 0.48)
        ap = Vector((math.sin(ang) * rad, 1.15 + math.cos(ang) * rad, z_top))
        add_willow_curtain(
            bm_leaf, uv_l,
            origin=ap,
            yaw=ang + rng.uniform(-0.45, 0.45),
            width=rng.uniform(1.85, 2.55),
            drop=rng.uniform(2.35, 3.35),
            billow=0.44,
            sway_out=0.38,
            segs_u=2, segs_v=3,
        )

    wood_obj = finalize_mesh("WillowTrunk", bm_wood, bark_mat)
    leaf_obj = finalize_mesh("WillowCanopy", bm_leaf, leaf_mat, normal_centers=[(crown_center, 4.5)], up_bias=0.36)
    objs = [wood_obj, leaf_obj]
    shift_objects_min_z_zero(objs)
    return objs


def build_broad_tree(
    prefix: str,
    bark_mat_name: str,
    bark_tex: Path,
    leaf_mat_name: str,
    leaf_tex: Path,
    seed: int,
    trunk_h: float,
    crown_radius_xy: float,
    crown_h_top: float,
    n_primary: int = 5,
    card_count_scale: float = 1.0,
) -> list[bpy.types.Object]:
    """Build Laurel / Ficus or Jacaranda with broad multi-tiered stylized canopy."""
    reset_scene()
    rng = random.Random(seed)
    bark_mat = make_bark_material(bark_mat_name, bark_tex, TEX_DIR / "bark_normal_256.jpg")
    leaf_mat = make_leaf_material(leaf_mat_name, leaf_tex, roughness=0.70)

    bm_wood = bmesh.new()
    uv_w = bm_wood.loops.layers.uv.new("UVMap")

    # Sturdy gnarled flared trunk (~3.2m before fork), encalado lower ~1.2m
    trunk_pts = [
        Vector((0.0, 0.0, 0.0)),
        Vector((rng.uniform(-0.10, 0.10), rng.uniform(-0.10, 0.10), trunk_h * 0.42)),
        Vector((rng.uniform(-0.14, 0.14), rng.uniform(-0.14, 0.14), trunk_h * 0.78)),
        Vector((rng.uniform(-0.08, 0.08), rng.uniform(-0.08, 0.08), trunk_h)),
    ]
    add_tube(
        bm_wood, uv_w, trunk_pts,
        radii=[0.42, 0.30, 0.26, 0.23],
        segs_len=12, segs_rad=10,
        v_start=0.0, v_end=0.95,  # bottom 0..0.28 maps encalado (~1.15–1.25m)!
        flare_lobes=5, flare_amp=0.34, flare_phase=rng.uniform(0, math.pi),
        cap_end=True,
    )

    lobes: list[tuple[Vector, float]] = []
    # Main upper central sub-crown lobe
    top_fork = trunk_pts[-1]
    c_top = Vector((rng.uniform(-0.25, 0.25), rng.uniform(-0.25, 0.25), crown_h_top - 1.75))
    lobes.append((c_top, crown_radius_xy * 0.62))

    # Central upward branch to crown peak
    add_tube(
        bm_wood, uv_w,
        [top_fork, top_fork + Vector((0.2, -0.15, 1.5)), c_top + Vector((0.0, 0.0, 0.4))],
        radii=[0.16, 0.11, 0.045],
        segs_len=7, segs_rad=6,
        v_start=0.40, v_end=0.98, cap_end=True,
    )

    # Spreading primary limbs + secondary twigs defining organic sub-crowns
    for i in range(n_primary):
        ang = 2.0 * math.pi * (i / n_primary) + rng.uniform(-0.24, 0.24)
        dx, dy = math.sin(ang), math.cos(ang)
        reach = crown_radius_xy * rng.uniform(0.62, 0.80)
        end_z = crown_h_top - rng.uniform(2.6, 3.85)
        start = eval_bezier(trunk_pts, rng.uniform(0.76, 0.98))
        p1 = start + Vector((dx * reach * 0.42, dy * reach * 0.42, (end_z - start.z) * 0.65))
        p2 = Vector((start.x + dx * reach, start.y + dy * reach, end_z))
        add_tube(
            bm_wood, uv_w, [start, p1, p2],
            radii=[0.17, 0.115, 0.055],
            segs_len=7, segs_rad=7,
            v_start=0.38, v_end=0.98, cap_end=True,
        )
        lobes.append((p2 + Vector((0.0, 0.0, 0.45)), rng.uniform(2.05, 2.55)))

        # Two outward-forked secondary twigs per primary limb
        for s in (-1, 1):
            sang = ang + s * rng.uniform(0.45, 0.72)
            sdx, sdy = math.sin(sang), math.cos(sang)
            s_start = eval_bezier([start, p1, p2], 0.52)
            s_end = s_start + Vector((sdx * rng.uniform(1.35, 2.05), sdy * rng.uniform(1.35, 2.05), rng.uniform(0.75, 1.55)))
            add_tube(
                bm_wood, uv_w, [s_start, s_start.lerp(s_end, 0.5) + Vector((0, 0, 0.35)), s_end],
                radii=[0.085, 0.055, 0.025],
                segs_len=5, segs_rad=5,
                v_start=0.45, v_end=0.98, cap_end=True,
            )
            lobes.append((s_end + Vector((0.0, 0.0, 0.18)), rng.uniform(1.45, 1.85)))

    bm_leaf = bmesh.new()
    uv_l = bm_leaf.loops.layers.uv.new("UVMap")

    # Populate each sub-crown lobe with crossed domed/cupped leaf-cluster cards
    for l_idx, (lc, lr) in enumerate(lobes):
        base_n = 11 if l_idx == 0 else (7 if lr > 1.95 else 4)
        n_clusters = max(3, int(round(base_n * card_count_scale)))
        for k in range(n_clusters):
            # Golden-angle Fibonacci distribution over lobe shell (flattened slightly below)
            phi = math.acos(1.0 - 2.0 * ((k + 0.5) / n_clusters))
            theta = 2.0 * math.pi * k * 0.6180339 + rng.uniform(-0.25, 0.25)
            d = Vector((math.sin(phi) * math.cos(theta), math.sin(phi) * math.sin(theta), math.cos(phi) * 0.72))
            pos = lc + d * (lr * rng.uniform(0.38, 0.76))
            size = rng.uniform(1.75, 2.65) * (lr / 2.2) ** 0.45
            size = max(1.65, min(size, 2.95))

            # Orient card outward from lobe center + varied roll & upward pitch for lush fullness
            up_dir = (d * 0.72 + Vector((0.0, 0.0, 0.45))).normalized()
            base_q = Vector((0.0, 0.0, 1.0)).rotation_difference(up_dir)
            twist = Quaternion(up_dir, rng.uniform(0.0, math.tau))
            tilt = Quaternion(Vector((1, 0, 0)), rng.uniform(-0.42, 0.42))
            add_cupped_leaf_card(bm_leaf, uv_l, pos, size, twist @ base_q @ tilt, cup=0.26)

            # On main hero clusters, add a perpendicular cross-card for volumetric silhouette
            if k % 2 == 0 or l_idx == 0:
                cross_q = Quaternion(Vector((0.0, 1.0, 0.0)), math.radians(rng.uniform(58, 78)))
                spin_q = Quaternion(up_dir, rng.uniform(0.0, math.tau))
                add_cupped_leaf_card(bm_leaf, uv_l, pos, size * 0.90, spin_q @ base_q @ cross_q, cup=0.20)

    wood_obj = finalize_mesh(f"{prefix}Trunk", bm_wood, bark_mat)
    leaf_obj = finalize_mesh(f"{prefix}Canopy", bm_leaf, leaf_mat, normal_centers=lobes, up_bias=0.38)
    objs = [wood_obj, leaf_obj]
    shift_objects_min_z_zero(objs)
    return objs


def export_glb(objs: list[bpy.types.Object], out_path: Path) -> tuple[int, int, tuple[float, float, float]]:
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
    xs = [p.x for p in pts]
    ys = [p.y for p in pts]
    zs = [p.z for p in pts]
    # Blender -> glTF Y-up dimensions (W, H, D)
    dim_gltf = (max(xs) - min(xs), max(zs) - min(zs), max(ys) - min(ys))
    size_b = out_path.stat().st_size
    print(
        f"[EXPORT] {out_path.name}: {size_b:,d} bytes ({size_b/1024:.1f} KB), "
        f"{tris:,d} tris, glTF minY={min(zs):.4f}, maxY={max(zs):.3f}, "
        f"bbox(WxHxD)=({dim_gltf[0]:.2f} x {dim_gltf[1]:.2f} x {dim_gltf[2]:.2f} m)"
    )
    return size_b, tris, dim_gltf


def render_preview(fname: str, cam_pos: tuple[float, float, float], target: tuple[float, float, float], ground_r: float = 14.0) -> None:
    PREVIEW_DIR.mkdir(parents=True, exist_ok=True)
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE_NEXT"
    scene.render.resolution_x = 800
    scene.render.resolution_y = 600
    scene.render.image_settings.file_format = "PNG"
    scene.eevee.taa_render_samples = 16
    scene.view_settings.view_transform = "Standard"

    # Bright Querétaro daylight sky world
    world = bpy.data.worlds.new("PreviewWorld")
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
    ramp.color_ramp.elements[0].color = (0.78, 0.85, 0.92, 1.0)
    ramp.color_ramp.elements[1].position = 0.45
    ramp.color_ramp.elements[1].color = (0.34, 0.57, 0.84, 1.0)
    wnt.links.new(tc.outputs["Generated"], sep.inputs["Vector"])
    wnt.links.new(sep.outputs["Z"], ramp.inputs["Fac"])
    wnt.links.new(ramp.outputs["Color"], bg.inputs["Color"])
    wnt.links.new(bg.outputs["Background"], wout.inputs["Surface"])

    # Warm sun + sky fill
    for name, rot, col, energy in (
        ("KeySun", (math.radians(48), 0.0, math.radians(135)), (1.0, 0.95, 0.86), 3.2),
        ("FillSun", (math.radians(60), 0.0, math.radians(-45)), (0.68, 0.80, 1.0), 1.0),
    ):
        ld = bpy.data.lights.new(name, type="SUN")
        ld.color = col
        ld.energy = energy
        lo = bpy.data.objects.new(name, ld)
        lo.rotation_euler = rot
        bpy.context.collection.objects.link(lo)

    # Preview-only ground disc
    bpy.ops.mesh.primitive_circle_add(vertices=32, radius=ground_r, fill_type="NGON", location=(0.0, 0.0, 0.0))
    gnd = bpy.context.active_object
    gm = bpy.data.materials.new("PreviewGround")
    gm.use_nodes = True
    gm.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.58, 0.56, 0.50, 1.0)
    gm.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.92
    gnd.data.materials.append(gm)

    cd = bpy.data.cameras.new("Cam")
    cd.lens = 34.0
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

    # 1. Willow (Sabino / Sauce llorón)
    w_objs = build_willow()
    export_glb(w_objs, OUT_DIR / "univ_tree_willow.glb")
    if not skip_renders:
        render_preview("univ_tree_willow.png", (11.5, -10.5, 5.2), (0.0, 0.8, 4.4))

    # 2. Laurel de la India / Ficus
    l_objs = build_broad_tree(
        prefix="Laurel",
        bark_mat_name="LaurelBarkMat",
        bark_tex=TEX_DIR / "bark_laurel_encalado.jpg",
        leaf_mat_name="LaurelLeafMat",
        leaf_tex=TEX_DIR / "leaf_laurel_512.png",
        seed=207,
        trunk_h=3.25,
        crown_radius_xy=4.15,
        crown_h_top=9.6,
        n_primary=5,
        card_count_scale=1.0,
    )
    export_glb(l_objs, OUT_DIR / "univ_tree_laurel.glb")
    if not skip_renders:
        render_preview("univ_tree_laurel.png", (11.5, -11.5, 5.4), (0.0, 0.0, 4.7))

    # 3. Jacaranda (distinct broader silhouette & lavender-violet blossoms)
    j_objs = build_broad_tree(
        prefix="Jacaranda",
        bark_mat_name="JacarandaBarkMat",
        bark_tex=TEX_DIR / "bark_willow_encalado.jpg",
        leaf_mat_name="JacarandaBlossomLeafMat",
        leaf_tex=TEX_DIR / "leaf_jacaranda_512.png",
        seed=319,
        trunk_h=2.95,
        crown_radius_xy=4.45,
        crown_h_top=9.2,
        n_primary=6,
        card_count_scale=0.92,
    )
    export_glb(j_objs, OUT_DIR / "univ_tree_jacaranda.glb")
    if not skip_renders:
        render_preview("univ_tree_jacaranda.png", (11.8, -11.5, 5.3), (0.0, 0.0, 4.6))


if __name__ == "__main__":
    main()
