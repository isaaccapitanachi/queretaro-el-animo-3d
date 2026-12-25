#!/usr/bin/env python3
"""Build Puente de los Enamorados hero GLB for the 2.6 km Av. Universidad corridor.

Exports (glTF 2.0 Y-up):
  - public/models/univ_puente_enamorados.glb (< 300 KB)

Coordinate contract (glTF Y-up):
  - Origin (0, 0, 0) = center of bridge span at approach deck height (deckY = 0.000 at |z| = 7.80 m).
  - Walking width along X: 3.20 m clear deck (3.64 m stone fascia, piers out to +-1.90 m).
  - Span along Z: 15.60 m total deck (Z in [-7.80, +7.80]), 10.40 m clear stone arch opening
    (Z in [-5.20, +5.20], clearing the 9.70 m trench top).
  - Arch deck crown at z = 0: y = +0.58 m; arch intrados crown y = +0.04 m.
  - Deep masonry abutments extend down to y = -3.60 m (below riverbed -3.15 m) so zero floating!
  - Material `BridgeLampGlassEmissive` on the 4 corner pier lanterns for Day/Sunset/Night toggle.

Run headless:
  /Applications/Blender.app/Contents/MacOS/Blender --background --python-exit-code 1 --python scripts/blender/build_univ_enamorados.py
"""
from __future__ import annotations

import math
import os
import random
from pathlib import Path

import bmesh
import bpy
from mathutils import Matrix, Vector

ROOT = Path(__file__).resolve().parents[2]
TEX_DIR = ROOT / "refs" / "pbr_kit" / "blender_512"
OUT_GLB = ROOT / "public" / "models" / "univ_puente_enamorados.glb"
PREVIEW_DIR = ROOT / "refs" / "avenida_universidad" / "blender_previews"

# Bridge dimensions (meters)
HALF_SPAN = 7.80          # total length = 15.60 m along Z (Blender Y)
ARCH_HALF = 5.20          # clear arch opening = 10.40 m
DECK_HALF_W = 1.60        # clear walkway = 3.20 m
FASCIA_HALF_W = 1.82      # stone spandrel wall outer face
ABUT_BOT_Z = -3.60        # deep masonry foundation below trenchFloorY (-3.15 m)
ARCH_SPRING_Z = -1.70     # where arch curve meets vertical abutment pier wall
ARCH_CROWN_Z = 0.04       # arch underside apex at y=0 (2.34 m above water -2.30 m)
DECK_CROWN_RISE = 0.56    # gentle camelback deck peak at center z=0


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


def deck_z_at(y: float) -> float:
    """Gentle parabolic deck elevation (0.000 at |y| = HALF_SPAN, +0.56 at y = 0)."""
    t = min(1.0, abs(y) / HALF_SPAN)
    return DECK_CROWN_RISE * (1.0 - t * t) ** 1.15


def arch_intrados_z(y: float) -> float:
    """Elliptical segmental stone arch underside elevation."""
    t = min(1.0, abs(y) / ARCH_HALF)
    return ARCH_SPRING_Z + (ARCH_CROWN_Z - ARCH_SPRING_Z) * math.sqrt(max(0.0, 1.0 - t * t))


def make_pbr_tex_mat(
    name: str,
    diff_path: Path,
    norm_path: Path | None = None,
    roughness: float = 0.84,
    norm_strength: float = 0.75,
) -> bpy.types.Material:
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Roughness"].default_value = roughness
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = 0.25

    td = nt.nodes.new("ShaderNodeTexImage")
    td.image = load_packed_image(diff_path, "sRGB")
    td.extension = "REPEAT"
    nt.links.new(td.outputs["Color"], bsdf.inputs["Base Color"])

    if norm_path is not None:
        tn = nt.nodes.new("ShaderNodeTexImage")
        tn.image = load_packed_image(norm_path, "Non-Color")
        tn.extension = "REPEAT"
        nm = nt.nodes.new("ShaderNodeNormalMap")
        nm.inputs["Strength"].default_value = norm_strength
        nt.links.new(tn.outputs["Color"], nm.inputs["Color"])
        nt.links.new(nm.outputs["Normal"], bsdf.inputs["Normal"])

    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return mat


def make_metal_mat(
    name: str,
    color: tuple[float, float, float],
    metallic: float = 0.85,
    roughness: float = 0.36,
) -> bpy.types.Material:
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (*color, 1.0)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    return mat


def make_emissive_glass_mat(name: str) -> bpy.types.Material:
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (1.0, 0.89, 0.65, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.16
    if "Emission Color" in bsdf.inputs:
        bsdf.inputs["Emission Color"].default_value = (1.0, 0.70, 0.28, 1.0)
        bsdf.inputs["Emission Strength"].default_value = 1.8
    return mat


def box_uv(face: bmesh.types.BMFace, uv_layer, scale: float = 0.32) -> None:
    n = face.normal
    ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
    for loop in face.loops:
        co = loop.vert.co
        if az >= ax and az >= ay:
            loop[uv_layer].uv = (co.x * scale, co.y * scale)
        elif ax >= ay:
            loop[uv_layer].uv = (co.y * scale, co.z * scale)
        else:
            loop[uv_layer].uv = (co.x * scale, co.z * scale)


def add_box(
    bm: bmesh.types.BMesh,
    uv_layer,
    center: Vector,
    size: Vector,
    uv_scale: float = 0.34,
    rot_x: float = 0.0,
    bevel_w: float = 0.0,
    uv_override: tuple[float, float] | None = None,
) -> None:
    tmp = bmesh.new()
    bmesh.ops.create_cube(tmp, size=1.0, matrix=Matrix.Diagonal((size.x, size.y, size.z, 1.0)))
    if bevel_w > 0.0:
        bmesh.ops.bevel(tmp, geom=list(tmp.edges), offset=bevel_w, segments=1, affect="EDGES", clamp_overlap=True)
    xform = Matrix.Translation(center) @ Matrix.Rotation(rot_x, 4, "X")
    vmap = {v: bm.verts.new(xform @ v.co) for v in tmp.verts}
    for f in tmp.faces:
        nf = bm.faces.new([vmap[v] for v in f.verts])
        nf.smooth = False
        nf.normal_update()
        if uv_override is not None:
            for lp in nf.loops:
                lp[uv_layer].uv = uv_override
        else:
            box_uv(nf, uv_layer, scale=uv_scale)
    tmp.free()


def add_shared_box(
    bm: bmesh.types.BMesh,
    uv_layer,
    center: Vector,
    size: Vector,
    rot_x: float = 0.0,
    uv_override: tuple[float, float] = (0.5, 0.5),
) -> None:
    """Compact 8-vertex box for thin iron bars/padlocks (3x smaller in glTF!)."""
    tmp = bmesh.new()
    bmesh.ops.create_cube(tmp, size=1.0, matrix=Matrix.Diagonal((size.x, size.y, size.z, 1.0)))
    xform = Matrix.Translation(center) @ Matrix.Rotation(rot_x, 4, "X")
    vmap = {v: bm.verts.new(xform @ v.co) for v in tmp.verts}
    for f in tmp.faces:
        nf = bm.faces.new([vmap[v] for v in f.verts])
        nf.smooth = True
        for lp in nf.loops:
            lp[uv_layer].uv = uv_override
    tmp.free()


def make_obj(name: str, bm: bmesh.types.BMesh, mat: bpy.types.Material, smooth: bool = False) -> bpy.types.Object:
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


def build_enamorados() -> list[bpy.types.Object]:
    reset_scene()
    stone_mat = make_pbr_tex_mat(
        "BridgeCanteraMat",
        TEX_DIR / "enamorados_cantera_512.jpg",
        TEX_DIR / "enamorados_stone_nor_256.jpg",
        roughness=0.86,
        norm_strength=0.78,
    )
    deck_mat = make_pbr_tex_mat(
        "BridgeDeckPaverMat",
        TEX_DIR / "enamorados_pavers_512.jpg",
        norm_path=None,
        roughness=0.82,
    )
    iron_mat = make_metal_mat("BridgeIronMat", color=(0.08, 0.09, 0.10), metallic=0.84, roughness=0.38)
    brass_mat = make_metal_mat("BridgeBrassMat", color=(0.58, 0.42, 0.22), metallic=0.88, roughness=0.32)
    glass_mat = make_emissive_glass_mat("BridgeLampGlassEmissive")
    locks_mat = make_pbr_tex_mat(
        "BridgeLocksMat",
        TEX_DIR / "enamorados_locks_palette.png",
        norm_path=None,
        roughness=0.34,
    )
    locks_mat.node_tree.nodes["Principled BSDF"].inputs["Metallic"].default_value = 0.72

    bm_stone = bmesh.new()
    uv_s = bm_stone.loops.layers.uv.new("UVMap")
    bm_deck = bmesh.new()
    uv_d = bm_deck.loops.layers.uv.new("UVMap")
    bm_iron = bmesh.new()
    uv_i = bm_iron.loops.layers.uv.new("UVMap")
    bm_brass = bmesh.new()
    uv_b = bm_brass.loops.layers.uv.new("UVMap")
    bm_glass = bmesh.new()
    uv_g = bm_glass.loops.layers.uv.new("UVMap")
    bm_locks = bmesh.new()
    uv_l = bm_locks.loops.layers.uv.new("UVMap")

    # 1. Arched masonry spandrel body & barrel vault across clear span [-ARCH_HALF, +ARCH_HALF]
    n_arch = 18
    ys = [-ARCH_HALF + (2.0 * ARCH_HALF) * (i / n_arch) for i in range(n_arch + 1)]
    for i in range(n_arch):
        y0, y1 = ys[i], ys[i + 1]
        zt0, zt1 = deck_z_at(y0) - 0.06, deck_z_at(y1) - 0.06
        zb0, zb1 = arch_intrados_z(y0), arch_intrados_z(y1)
        xL, xR = -FASCIA_HALF_W, FASCIA_HALF_W

        v = [
            bm_stone.verts.new((xL, y0, zb0)),
            bm_stone.verts.new((xR, y0, zb0)),
            bm_stone.verts.new((xR, y0, zt0)),
            bm_stone.verts.new((xL, y0, zt0)),
            bm_stone.verts.new((xL, y1, zb1)),
            bm_stone.verts.new((xR, y1, zb1)),
            bm_stone.verts.new((xR, y1, zt1)),
            bm_stone.verts.new((xL, y1, zt1)),
        ]
        # Intrados (bottom arch vault), left facade, right facade, top sub-deck
        quads = (
            (v[0], v[4], v[5], v[1]),  # bottom intrados
            (v[0], v[3], v[7], v[4]),  # -X side facade
            (v[1], v[5], v[6], v[2]),  # +X side facade
            (v[3], v[2], v[6], v[7]),  # top under deck
        )
        for q in quads:
            f = bm_stone.faces.new(q)
            f.smooth = (q == quads[0])
            f.normal_update()
            box_uv(f, uv_s, scale=0.34)

    # 2. Carved projecting cantera voussoir arch ring blocks + keystone on both sides
    # Note: in Blender, rotating around +X by +tilt sends +Y upward (+Z), matching tangent (dy, dz)!
    # Wait: dy = +ARCH_HALF*sin(t_ang) > 0, dz = (CROWN-SPRING)*cos(t_ang) -> tangent slope atan2(dz, dy).
    # Verify on left side (y<0, t_ang<pi/2): dz>0 so arch climbs upward as y increases -> +tilt aligns box with curve!
    n_vous = 15
    for sx in (-1.0, 1.0):
        for k in range(n_vous):
            ang_frac = (k + 0.5) / n_vous
            t_ang = math.pi * (0.05 + 0.90 * ang_frac)
            yc = -ARCH_HALF * math.cos(t_ang)
            zc = ARCH_SPRING_Z + (ARCH_CROWN_Z - ARCH_SPRING_Z) * math.sin(t_ang)
            is_key = (k == n_vous // 2)
            # Tangent vector in YZ plane as t_ang increases
            ty = ARCH_HALF * math.sin(t_ang)
            tz = (ARCH_CROWN_Z - ARCH_SPRING_Z) * math.cos(t_ang)
            # Outward radial unit normal in YZ plane (perpendicular to tangent, pointing up/out of arch)
            tlen = math.hypot(ty, tz)
            ny, nz = -tz / tlen, ty / tlen
            # Radial stone voussoir (taller radially than wide, hugging ellipse cleanly!)
            tilt = math.atan2(tz, ty)
            bh = 0.44 if is_key else 0.36
            bw = 0.38 if is_key else 0.30
            proj = 0.11 if is_key else 0.065
            # Slightly offset outward along radial normal so intrados flush meets barrel
            cy = yc + ny * (bh * 0.42)
            cz = zc + nz * (bh * 0.42)
            add_box(
                bm_stone, uv_s,
                center=Vector((sx * (FASCIA_HALF_W + proj * 0.42), cy, cz)),
                size=Vector((proj + 0.08, bw, bh)),
                uv_scale=0.48,
                rot_x=tilt,
                bevel_w=0.0,
            )

    # 3. Deep battered masonry abutments & approach walls (Y in [-HALF_SPAN,-ARCH_HALF] and [+ARCH_HALF,+HALF_SPAN])
    abut_len = HALF_SPAN - ARCH_HALF
    for sy in (-1.0, 1.0):
        ym = sy * (ARCH_HALF + abut_len * 0.5)
        zt_in = deck_z_at(ARCH_HALF) - 0.06
        zt_out = deck_z_at(HALF_SPAN) - 0.06
        zt_mid = 0.5 * (zt_in + zt_out)
        h_total = zt_mid - ABUT_BOT_Z
        # Main masonry abutment pier block seated down to y=-3.60 m!
        add_box(
            bm_stone, uv_s,
            center=Vector((0.0, ym, ABUT_BOT_Z + h_total * 0.5)),
            size=Vector((FASCIA_HALF_W * 2.0 + 0.12, abut_len, h_total)),
            uv_scale=0.30,
        )
        # Flared stone footing plinth along riverbed edge
        add_box(
            bm_stone, uv_s,
            center=Vector((0.0, sy * (ARCH_HALF + 0.35), ABUT_BOT_Z + 0.55)),
            size=Vector((FASCIA_HALF_W * 2.0 + 0.56, 1.05, 1.10)),
            uv_scale=0.30,
        )

    # 4. Cobblestone arched walking deck & continuous molded side curb cornices
    n_deck = 16
    dys = [-HALF_SPAN + (2.0 * HALF_SPAN) * (i / n_deck) for i in range(n_deck + 1)]
    for i in range(n_deck):
        y0, y1 = dys[i], dys[i + 1]
        z0, z1 = deck_z_at(y0), deck_z_at(y1)
        # Walking pavers
        dv = [
            bm_deck.verts.new((-DECK_HALF_W, y0, z0)),
            bm_deck.verts.new((DECK_HALF_W, y0, z0)),
            bm_deck.verts.new((DECK_HALF_W, y1, z1)),
            bm_deck.verts.new((-DECK_HALF_W, y1, z1)),
        ]
        df = bm_deck.faces.new(dv)
        df.smooth = True
        for lp in df.loops:
            lp[uv_d].uv = (lp.vert.co.x * 0.45 + 0.5, lp.vert.co.y * 0.35)

        # Raised molded stone cornice/curb strip along both edges (clean quad box, no heavy bevel)
        for sx in (-1.0, 1.0):
            x_in = sx * DECK_HALF_W
            x_out = sx * (FASCIA_HALF_W + 0.14)
            xa, xb = (x_in, x_out) if sx > 0 else (x_out, x_in)
            zb0, zt0 = z0 - 0.12, z0 + 0.15
            zb1, zt1 = z1 - 0.12, z1 + 0.15
            cv = [
                bm_stone.verts.new((xa, y0, zb0)), bm_stone.verts.new((xb, y0, zb0)),
                bm_stone.verts.new((xb, y0, zt0)), bm_stone.verts.new((xa, y0, zt0)),
                bm_stone.verts.new((xa, y1, zb1)), bm_stone.verts.new((xb, y1, zb1)),
                bm_stone.verts.new((xb, y1, zt1)), bm_stone.verts.new((xa, y1, zt1)),
            ]
            for q in (
                (cv[3], cv[2], cv[6], cv[7]),  # top
                (cv[0], cv[3], cv[7], cv[4]),  # -X
                (cv[1], cv[5], cv[6], cv[2]),  # +X
                (cv[0], cv[4], cv[5], cv[1]),  # bottom
            ):
                cf = bm_stone.faces.new(q)
                cf.smooth = False
                cf.normal_update()
                box_uv(cf, uv_s, scale=0.45)

    # 5. Four corner cantera lantern piers + caps + colonial brass/glass lanterns
    pier_ys = (-7.35, 7.35)
    pier_xs = (-1.74, 1.74)
    for px in pier_xs:
        for py in pier_ys:
            bz = deck_z_at(py) - 0.05
            add_box(bm_stone, uv_s, Vector((px, py, bz + 0.62)), Vector((0.52, 0.52, 1.24)), uv_scale=0.48)
            add_box(bm_stone, uv_s, Vector((px, py, bz + 1.28)), Vector((0.64, 0.64, 0.11)), uv_scale=0.48)
            add_box(bm_stone, uv_s, Vector((px, py, bz + 1.36)), Vector((0.46, 0.46, 0.06)), uv_scale=0.48)

            lz = bz + 1.40
            add_shared_box(bm_brass, uv_b, Vector((px, py, lz + 0.04)), Vector((0.26, 0.26, 0.08)))
            add_box(bm_glass, uv_g, Vector((px, py, lz + 0.26)), Vector((0.22, 0.22, 0.34)), uv_override=(0.5, 0.5))
            for cx in (-0.125, 0.125):
                for cy in (-0.125, 0.125):
                    add_shared_box(bm_brass, uv_b, Vector((px + cx, py + cy, lz + 0.26)), Vector((0.024, 0.024, 0.36)))
            add_shared_box(bm_brass, uv_b, Vector((px, py, lz + 0.46)), Vector((0.36, 0.36, 0.06)))
            add_shared_box(bm_brass, uv_b, Vector((px, py, lz + 0.53)), Vector((0.20, 0.20, 0.09)))
            add_shared_box(bm_brass, uv_b, Vector((px, py, lz + 0.62)), Vector((0.06, 0.06, 0.11)))

    # 6. Black wrought-iron arched side railings (balusters, mid/top rails, forged center emblem)
    rail_y0, rail_y1 = -7.08, 7.08
    rail_h = 1.06
    n_rail_seg = 12
    rys = [rail_y0 + (rail_y1 - rail_y0) * (i / n_rail_seg) for i in range(n_rail_seg + 1)]
    for sx in (-1.0, 1.0):
        rx = sx * 1.72
        for i in range(n_rail_seg):
            y0, y1 = rys[i], rys[i + 1]
            z0, z1 = deck_z_at(y0), deck_z_at(y1)
            ym, zm = 0.5 * (y0 + y1), 0.5 * (z0 + z1)
            slope = math.atan2(z1 - z0, y1 - y0)
            sl = math.hypot(y1 - y0, z1 - z0) + 0.015
            add_shared_box(bm_iron, uv_i, Vector((rx, ym, zm + rail_h)), Vector((0.065, sl, 0.048)), rot_x=slope)
            add_shared_box(bm_iron, uv_i, Vector((rx, ym, zm + rail_h - 0.16)), Vector((0.036, sl, 0.028)), rot_x=slope)
            add_shared_box(bm_iron, uv_i, Vector((rx, ym, zm + 0.19)), Vector((0.042, sl, 0.030)), rot_x=slope)

        # Vertical wrought-iron balusters every ~0.47 m
        n_bal = 30
        for j in range(n_bal + 1):
            by = rail_y0 + (rail_y1 - rail_y0) * (j / n_bal)
            bz = deck_z_at(by)
            is_post = (j % 6 == 0)
            bw = 0.050 if is_post else 0.026
            add_shared_box(bm_iron, uv_i, Vector((rx, by, bz + 0.15 + (rail_h - 0.15) * 0.5)), Vector((bw, bw, rail_h - 0.14)))
            if j < n_bal and j % 2 == 0:
                ny = by + (rail_y1 - rail_y0) / n_bal
                my = 0.5 * (by + ny)
                mz = deck_z_at(my) + rail_h - 0.08
                add_shared_box(bm_iron, uv_i, Vector((rx, my, mz)), Vector((0.024, 0.09, 0.09)), rot_x=math.radians(45))

        # Refined center wrought-iron & brass crest medallion
        cz = deck_z_at(0.0) + 0.60
        add_shared_box(bm_iron, uv_i, Vector((rx, 0.0, cz)), Vector((0.030, 0.68, 0.32)))
        add_shared_box(bm_brass, uv_b, Vector((rx + sx * 0.017, 0.0, cz)), Vector((0.016, 0.40, 0.20)))

    # 7. Romantic padlocks clipped directly onto balusters & horizontal rails near center span!
    rng = random.Random(2026)
    n_bal = 30
    for sx in (-1.0, 1.0):
        rx = sx * 1.72
        for _ in range(44):
            mode = rng.random()
            if mode < 0.55:
                j = max(6, min(24, int(round(rng.gauss(15, 4.2)))))
                ly = rail_y0 + (rail_y1 - rail_y0) * (j / n_bal)
                lz = deck_z_at(ly) + rng.uniform(0.28, 0.88)
            else:
                ly = max(-4.4, min(4.4, rng.gauss(0.0, 2.0)))
                rail_z = rng.choice((0.19, rail_h - 0.16, rail_h))
                lz = deck_z_at(ly) + rail_z - 0.042
            out_dir = rng.choice((-1.0, 1.0))
            lx = rx + out_dir * 0.024
            col_idx = rng.randrange(8)
            u_pal = (col_idx + 0.5) / 8.0
            add_shared_box(
                bm_locks, uv_l,
                center=Vector((lx, ly, lz)),
                size=Vector((0.036, rng.uniform(0.060, 0.090), rng.uniform(0.072, 0.108))),
                rot_x=rng.uniform(-0.14, 0.14),
                uv_override=(u_pal, 0.5),
            )

    objs = [
        make_obj("BridgeCantera", bm_stone, stone_mat),
        make_obj("BridgeDeck", bm_deck, deck_mat),
        make_obj("BridgeIron", bm_iron, iron_mat),
        make_obj("BridgeBrass", bm_brass, brass_mat),
        make_obj("BridgeGlass", bm_glass, glass_mat),
        make_obj("BridgePadlocks", bm_locks, locks_mat),
    ]
    return objs


def export_glb(objs: list[bpy.types.Object]) -> None:
    bpy.ops.object.select_all(action="DESELECT")
    tris = 0
    for o in objs:
        o.select_set(True)
        o.data.calc_loop_triangles()
        tris += len(o.data.loop_triangles)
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

    pts = [o.matrix_world @ v.co for o in objs for v in o.data.vertices]
    xs, ys, zs = [p.x for p in pts], [p.y for p in pts], [p.z for p in pts]
    size_b = OUT_GLB.stat().st_size
    print(
        f"[EXPORT] {OUT_GLB.name}: {size_b:,d} B ({size_b/1024:.1f} KB), {tris:,d} tris | "
        f"glTF X[{min(xs):.2f},{max(xs):.2f}] Y[{min(zs):.2f},{max(zs):.2f}] Z[{min(-max(ys),0):.2f}..{max(-min(ys),0):.2f}]"
    )


def render_preview(dusk: bool = True) -> None:
    PREVIEW_DIR.mkdir(parents=True, exist_ok=True)
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE_NEXT"
    scene.render.resolution_x = 960
    scene.render.resolution_y = 540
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
    bg.inputs["Strength"].default_value = 0.95 if dusk else 1.1
    tc = wnt.nodes.new("ShaderNodeTexCoord")
    sep = wnt.nodes.new("ShaderNodeSeparateXYZ")
    ramp = wnt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = 0.0
    ramp.color_ramp.elements[0].color = (0.92, 0.64, 0.44, 1.0) if dusk else (0.76, 0.86, 0.95, 1.0)
    ramp.color_ramp.elements[1].position = 0.45
    ramp.color_ramp.elements[1].color = (0.28, 0.30, 0.56, 1.0) if dusk else (0.34, 0.56, 0.84, 1.0)
    wnt.links.new(tc.outputs["Generated"], sep.inputs["Vector"])
    wnt.links.new(sep.outputs["Z"], ramp.inputs["Fac"])
    wnt.links.new(ramp.outputs["Color"], bg.inputs["Color"])
    wnt.links.new(bg.outputs["Background"], wout.inputs["Surface"])

    for name, rot, col, energy in (
        ("KeySun", (math.radians(52), 0.0, math.radians(128)), (1.0, 0.82, 0.62) if dusk else (1.0, 0.95, 0.88), 3.0),
        ("FillSun", (math.radians(56), 0.0, math.radians(-50)), (0.58, 0.68, 0.96), 1.0),
    ):
        ld = bpy.data.lights.new(name, type="SUN")
        ld.color = col
        ld.energy = energy
        lo = bpy.data.objects.new(name, ld)
        lo.rotation_euler = rot
        bpy.context.collection.objects.link(lo)

    # Preview-only river water slab at y = -2.30 m
    bpy.ops.mesh.primitive_plane_add(size=40.0, location=(0.0, 0.0, -2.30))
    wat = bpy.context.active_object
    wm = bpy.data.materials.new("PreviewWater")
    wm.use_nodes = True
    bsdf = wm.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (0.14, 0.22, 0.12, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.25
    wat.data.materials.append(wm)

    cd = bpy.data.cameras.new("Cam")
    cd.lens = 32.0
    co = bpy.data.objects.new("Cam", cd)
    bpy.context.collection.objects.link(co)
    scene.camera = co

    for fname, pos, tgt in (
        ("univ_puente_enamorados.png", (14.5, -10.5, 4.2), (0.0, 0.0, -0.35)),
        ("univ_puente_enamorados_close.png", (4.8, -4.6, 1.9), (1.3, 0.2, 0.8)),
    ):
        co.location = Vector(pos)
        co.rotation_euler = (Vector(tgt) - Vector(pos)).to_track_quat("-Z", "Y").to_euler()
        scene.render.filepath = str(PREVIEW_DIR / fname)
        bpy.ops.render.render(write_still=True)
        print(f"[PREVIEW] Saved {fname}")


def main() -> None:
    objs = build_enamorados()
    export_glb(objs)
    if os.environ.get("SKIP_RENDERS") != "1":
        render_preview(dusk=True)


if __name__ == "__main__":
    main()
