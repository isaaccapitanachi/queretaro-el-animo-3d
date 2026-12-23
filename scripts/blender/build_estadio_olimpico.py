"""
Build the real Estadio Olímpico de Querétaro hero model (PS1 / soft-nostalgia aesthetic):
  - public/models/estadio_olimpico.glb (< 300 KB, Closest/NearestFilter, export_yup=True)

Matched against aerial drone photos in refs/Refs_Alameda-GomezMorin/nuevas refs gomez morin/
(2.42.52, 2.46.01, 2.57.20, 2.59.43) and exact OSM block bounds from queretaro.json:
  - Block local (u, v): u=[-170..-50] (W ~118 m), v=[+20..+195] (L ~174 m), rotC = +0.362
  - Blender coords: -X = Av. Corregidora (main covered grandstand), +X = Péndulo Dome side,
                    +Y (glTF -Z) = Av. Constituyentes, -Y (glTF +Z) = Calle Gonzalo Río Arronte
  - Grounded at Z=0 with -2.40 m buried concrete skirt (glTF Y_min = -2.40 m)

Run headless with Blender 4.5 LTS:
  /Applications/Blender.app/Contents/MacOS/Blender --background --python scripts/blender/build_estadio_olimpico.py
"""

import math
import os

import bmesh
import bpy
import numpy as np
from mathutils import Vector

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))
OUT_MODELS_DIR = os.path.join(REPO_ROOT, "public", "models")
PREVIEW_DIR = os.environ.get(
    "ESTADIO_PREVIEW_DIR",
    "/Users/user/.gemini/antigravity/brain/acd060c9-d0a1-41f3-9dc0-199798f6ac39",
)

os.makedirs(OUT_MODELS_DIR, exist_ok=True)
os.makedirs(PREVIEW_DIR, exist_ok=True)

# ---------------------------------------------------------------------------
# Stadium layout constants (fits snugly inside 118 x 174 m OSM block!)
# ---------------------------------------------------------------------------
TRACK_CX = 6.0          # shifted slightly east so Corregidora (-X) grandstand has full depth
TRACK_STRAIGHT_HALF = 34.0  # straightaway runs y in [-34, +34]
R_TRACK_OUT = 33.5      # outer track curve radius -> outer X in [-27.5, +39.5], outer Y in [-67.5, +67.5]
R_TRACK_IN = 25.0       # inner curb radius (8 crisp running lanes!)


# ---------------------------------------------------------------------------
# Pure-NumPy PS1 texture helpers
# ---------------------------------------------------------------------------
def hex_rgba(h, a=255):
    h = h.lstrip("#")
    return np.array([int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16), a], dtype=np.uint8)


def add_grain(img, seed=42, strength=6):
    rng = np.random.default_rng(seed)
    n = rng.integers(-strength, strength + 1, size=(img.shape[0], img.shape[1], 1), dtype=np.int16)
    img[:, :, :3] = np.clip(img[:, :, :3].astype(np.int16) + n, 0, 255).astype(np.uint8)


def stadium_sdf(px, py):
    """Distance from stadium center oval (straight along y in [-sh, +sh]) in meters."""
    dy = np.maximum(0.0, np.abs(py) - TRACK_STRAIGHT_HALF)
    return np.sqrt(px ** 2 + dy ** 2)


def generate_field_texture():
    """
    256x512 PS1 texture (square texels matching 74 x 142 m oval!).
    Vivid royal-blue synthetic track with crisp delicate white lanes + mown olive-green pitch.
    """
    w, h = 256, 512
    img = np.zeros((h, w, 4), dtype=np.uint8)

    concrete = hex_rgba("#D6D3CB")
    blue_track = hex_rgba("#1B5BB8")
    blue_track_alt = hex_rgba("#2165C9")
    blue_dzone = hex_rgba("#1750A6")
    grass_a = hex_rgba("#5C8732")
    grass_b = hex_rgba("#6B953C")
    white = hex_rgba("#EEF3F8")

    # Square texel mapping: 74 m wide (256 px = 0.29 m/px), 142 m long (512 px = 0.28 m/px)!
    xs = np.linspace(-37.0, 37.0, w)[None, :]
    ys = np.linspace(71.0, -71.0, h)[:, None]
    d = stadium_sdf(xs, ys)

    img[:, :] = concrete

    # Solid vivid royal-blue running track oval
    track_mask = (d <= R_TRACK_OUT) & (d >= R_TRACK_IN)
    img[track_mask] = blue_track

    # 4 crisp delicate white lane bands (reads rich royal blue, zero moiré!)
    for lane in range(5):
        lr = R_TRACK_IN + (R_TRACK_OUT - R_TRACK_IN) * (lane / 4.0)
        if lane % 2 == 1 and lane < 4:
            nr = R_TRACK_IN + (R_TRACK_OUT - R_TRACK_IN) * ((lane + 1) / 4.0)
            img[(d >= lr) & (d < nr)] = blue_track_alt
        line_w = 0.42 if lane in (0, 4) else 0.16
        img[np.abs(d - lr) <= line_w] = white

    # Inside track oval: vivid royal-blue D-zones + mown olive-green soccer pitch!
    inside_oval = d < R_TRACK_IN
    img[inside_oval] = blue_dzone

    pw = 22.8
    pl = 40.5
    in_pitch = (np.abs(xs) <= pw) & (np.abs(ys) <= pl)
    stripe = ((ys + pl) / 6.75).astype(np.int32) % 2 == 0
    img[in_pitch & stripe] = grass_a
    img[in_pitch & ~stripe] = grass_b

    lw = 0.48
    img[in_pitch & ((np.abs(np.abs(xs) - pw) <= lw) | (np.abs(np.abs(ys) - pl) <= lw))] = white
    img[in_pitch & (np.abs(ys) <= lw * 0.85)] = white
    rc = np.sqrt(xs ** 2 + ys ** 2)
    img[(rc >= 6.8) & (rc <= 7.45)] = white
    img[rc <= 0.78] = white

    for sgn in (-1.0, 1.0):
        gy = sgn * pl
        p_edge = (
            ((np.abs(np.abs(xs) - 13.8) <= lw) & (np.abs(ys) >= pl - 12.8) & (np.abs(ys) <= pl))
            | ((np.abs(np.abs(ys) - (pl - 12.8)) <= lw) & (np.abs(xs) <= 13.8))
        )
        img[p_edge] = white
        g_edge = (
            ((np.abs(np.abs(xs) - 6.4) <= lw) & (np.abs(ys) >= pl - 4.8) & (np.abs(ys) <= pl))
            | ((np.abs(np.abs(ys) - (pl - 4.8)) <= lw) & (np.abs(xs) <= 6.4))
        )
        img[g_edge] = white
        sp_d = np.sqrt(xs ** 2 + (ys - sgn * (pl - 8.8)) ** 2)
        img[sp_d <= 0.65] = white
        d_arc = np.sqrt(xs ** 2 + (ys - gy) ** 2)
        img[inside_oval & ~in_pitch & (d_arc >= 7.6) & (d_arc <= 8.1)] = white

    add_grain(img, seed=301, strength=5)
    return img


def generate_seats_texture():
    """128x128 stepped royal-blue stadium seating rows with crisp light-concrete radial aisles."""
    w, h = 128, 128
    img = np.zeros((h, w, 4), dtype=np.uint8)
    blue_a = hex_rgba("#225BB5")
    blue_b = hex_rgba("#1A4791")
    step_shadow = hex_rgba("#0F2A56")
    aisle = hex_rgba("#CFCBC2")
    vom = hex_rgba("#181C24")

    for row in range(h):
        band = row % 8
        if band < 5:
            img[row, :] = blue_a if (row // 8) % 2 == 0 else blue_b
        elif band == 5:
            img[row, :] = aisle
        else:
            img[row, :] = step_shadow

    # Crisp radial concrete stairways every 32 px
    for sx in (0, 32, 64, 96):
        img[:, sx:sx + 3] = aisle
        img[:, sx + 3:sx + 4] = step_shadow

    # Dark concourse vomitorio portals along lower-middle band
    for vx in (14, 46, 78, 110):
        img[76:96, vx:vx + 10] = vom
        img[73:76, vx - 1:vx + 11] = aisle

    # Slight accent lighter stripe at very top parapet row
    img[0:5, :] = hex_rgba("#D8D5CD")
    add_grain(img, seed=302, strength=6)
    return img


def generate_facade_texture():
    """128x128 clean off-white concrete stadium exterior shell with recessed bays & vertical ribs."""
    w, h = 128, 128
    img = np.zeros((h, w, 4), dtype=np.uint8)
    wall = hex_rgba("#DBD9D2")
    rib = hex_rgba("#EAE8E2")
    bay = hex_rgba("#384252")
    bay_dk = hex_rgba("#242C38")
    plinth = hex_rgba("#B4B1A9")
    accent_blue = hex_rgba("#1D5CB8")

    img[:, :] = wall
    # Subtle royal-blue civic band along upper frieze
    img[6:13, :] = accent_blue
    # Lower concrete plinth & weathering grime near ground
    img[98:128, :] = plinth

    # Vertical architectural concrete fins & dark concourse bays
    for bx in range(0, w, 16):
        img[:, bx:bx + 3] = rib
        img[26:62, bx + 4:bx + 14] = bay
        img[26:32, bx + 4:bx + 14] = bay_dk
        img[72:96, bx + 5:bx + 13] = bay_dk

    add_grain(img, seed=303, strength=6)
    return img


def generate_glow_texture():
    """64x64 warm concourse window glow strip for dusk/night stadium warmth."""
    w, h = 64, 64
    img = np.zeros((h, w, 4), dtype=np.uint8)
    frame = hex_rgba("#2C3440")
    glow = hex_rgba("#FFE2A4")
    glow_hi = hex_rgba("#FFF4CE")
    img[:, :] = frame
    for x in range(4, w - 4, 14):
        img[12:52, x:x + 10] = glow
        img[16:30, x + 1:x + 9] = glow_hi
    add_grain(img, seed=304, strength=4)
    return img


def np_to_blender_image(name, arr_topdown):
    h, w, _ = arr_topdown.shape
    if name in bpy.data.images:
        bpy.data.images.remove(bpy.data.images[name])
    img = bpy.data.images.new(name=name, width=w, height=h, alpha=True)
    flipped = np.flipud(arr_topdown).astype(np.float32) / 255.0
    img.pixels.foreach_set(flipped.ravel())
    img.pack()
    return img


def save_png(arr_topdown, path):
    h, w, _ = arr_topdown.shape
    img = bpy.data.images.new("_tmp_save", width=w, height=h, alpha=True)
    flipped = np.flipud(arr_topdown).astype(np.float32) / 255.0
    img.pixels.foreach_set(flipped.ravel())
    img.filepath_raw = path
    img.file_format = "PNG"
    img.save()
    bpy.data.images.remove(img)


# ---------------------------------------------------------------------------
# Materials
# ---------------------------------------------------------------------------
def make_tex_mat(name, img, roughness=0.72, metallic=0.04, emission_strength=0.0):
    if name in bpy.data.materials:
        bpy.data.materials.remove(bpy.data.materials[name])
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = img
    tex.interpolation = "Closest"  # Exports as glTF magFilter=9728 NEAREST!
    tex.extension = "REPEAT"
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    if emission_strength > 0:
        nt.links.new(tex.outputs["Color"], bsdf.inputs["Emission Color"])
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return mat


def make_solid_mat(name, rgba, roughness=0.65, metallic=0.05, emission=None, emission_strength=0.0):
    if name in bpy.data.materials:
        bpy.data.materials.remove(bpy.data.materials[name])
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = rgba
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if emission is not None:
        bsdf.inputs["Emission Color"].default_value = emission
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


# ---------------------------------------------------------------------------
# Stadium oval curve parameterization (counter-clockwise around track!)
# ---------------------------------------------------------------------------
def oval_point(t, offset_r):
    """
    Smooth parameter t in [0, 1) traversing the rounded stadium track centerline:
      - east straight  (+X): going south->north
      - north curve    (+Y): wrapping east->west
      - west straight  (-X): going north->south  <-- Av. Corregidora main grandstand!
      - south curve    (-Y): wrapping west->east  <-- curved white end deck!
    Returns (x, y, nx, ny) where (nx, ny) is outward unit normal.
    """
    r = R_TRACK_OUT + offset_r
    sh = TRACK_STRAIGHT_HALF
    seg_s = 2.0 * sh
    seg_c = math.pi * r
    perim = 2.0 * seg_s + 2.0 * seg_c
    s = (t % 1.0) * perim

    if s < seg_s:
        # East straight (+X = +r), y from -sh -> +sh
        return (TRACK_CX + r, -sh + s, 1.0, 0.0)
    s -= seg_s
    if s < seg_c:
        # North semicircle (+Y), angle 0 -> pi
        a = (s / seg_c) * math.pi
        return (TRACK_CX + r * math.cos(a), sh + r * math.sin(a), math.cos(a), math.sin(a))
    s -= seg_c
    if s < seg_s:
        # West straight (-X = -r), y from +sh -> -sh (Av. Corregidora!)
        return (TRACK_CX - r, sh - s, -1.0, 0.0)
    s -= seg_s
    # South semicircle (-Y), angle pi -> 2*pi
    a = math.pi + (s / seg_c) * math.pi
    return (TRACK_CX + r * math.cos(a), -sh + r * math.sin(a), math.cos(a), math.sin(a))


def bowl_profile_at_s(t):
    """
    Return (has_canopy, tier_h, tier_depth, back_h) for any perimeter angle t!
    Matched to Estadio Olímpico photos (2.46.01, 2.57.20, 2.59.43):
      - West straight (t ~ 0.44..0.77, Av. Corregidora): tall 11.4 m grandstand + canopy!
      - South curved end (t ~ 0.77..0.95, Río Arronte): sweeping curved 6.2-9.5 m white end bowl!
      - East straight & North curve (t ~ 0.0..0.44, Dome/Constituyentes): low open 2.2 m perimeter wall!
    """
    def smoothstep(edge0, edge1, x):
        u = max(0.0, min(1.0, (x - edge0) / (edge1 - edge0)))
        return u * u * (3.0 - 2.0 * u)

    # Tall main Corregidora grandstand (smooth transition into curved south bowl!)
    west_rise = smoothstep(0.39, 0.45, t) * (1.0 - smoothstep(0.73, 0.81, t))
    # Sweeping curved south end bowl (0.72..0.97)
    south_curve = smoothstep(0.70, 0.77, t) * (1.0 - smoothstep(0.92, 0.98, t))

    main_w = max(west_rise, 0.62 * south_curve)
    tier_h = 2.0 + 9.4 * main_w
    tier_depth = 3.2 + 13.8 * main_w
    back_h = tier_h + 1.15 * main_w
    has_canopy = 0.455 <= t <= 0.745
    return has_canopy, tier_h, tier_depth, back_h


# ---------------------------------------------------------------------------
# Build Geometry (Blender coords: Z up, +Y north -> glTF -Z)
# ---------------------------------------------------------------------------
def build_estadio():
    bpy.ops.wm.read_factory_settings(use_empty=True)

    # Generate crisp PS1 textures
    field_arr = generate_field_texture()
    seats_arr = generate_seats_texture()
    facade_arr = generate_facade_texture()
    glow_arr = generate_glow_texture()

    img_field = np_to_blender_image("Tex_EstadioField", field_arr)
    img_seats = np_to_blender_image("Tex_EstadioSeats", seats_arr)
    img_facade = np_to_blender_image("Tex_EstadioFacade", facade_arr)
    img_glow = np_to_blender_image("Tex_EstadioGlow", glow_arr)

    mat_field = make_tex_mat("Mat_StadiumField", img_field, roughness=0.86, metallic=0.02)
    mat_seats = make_tex_mat("Mat_StadiumSeats", img_seats, roughness=0.72, metallic=0.05)
    mat_facade = make_tex_mat("Mat_StadiumFacade", img_facade, roughness=0.78, metallic=0.03)
    mat_glow = make_tex_mat("Mat_StadiumGlow", img_glow, roughness=0.35, metallic=0.05, emission_strength=0.95)
    mat_white = make_solid_mat("Mat_StadiumWhite", (0.88, 0.87, 0.84, 1.0), roughness=0.62, metallic=0.06)
    mat_steel = make_solid_mat("Mat_StadiumSteel", (0.20, 0.24, 0.30, 1.0), roughness=0.45, metallic=0.60)
    mat_lights = make_solid_mat(
        "Mat_StadiumLights", (1.0, 0.96, 0.86, 1.0), roughness=0.15, metallic=0.1,
        emission=(1.0, 0.93, 0.76, 1.0), emission_strength=2.4,
    )
    mat_brick = make_solid_mat("Mat_StadiumBrick", (0.64, 0.28, 0.20, 1.0), roughness=0.82, metallic=0.02)

    mats = [mat_field, mat_seats, mat_facade, mat_glow, mat_white, mat_steel, mat_lights, mat_brick]
    M_FIELD, M_SEATS, M_FACADE, M_GLOW, M_WHITE, M_STEEL, M_LIGHTS, M_BRICK = range(8)

    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")

    def tag_faces(verts, mat_idx, uvs=None):
        vset = set(verts)
        for f in bm.faces:
            if all(v in vset for v in f.verts):
                f.material_index = mat_idx
                if uvs is not None:
                    uvs(f)

    # --- 1. Oval Track + Pitch Floor Polygon (zero rectangular corner overhang!) ---
    segs = 44
    floor_center_v = bm.verts.new(Vector((TRACK_CX, 0.0, 0.08)))
    floor_ring_v = []
    for i in range(segs):
        px, py, _, _ = oval_point(i / segs, 1.4)
        floor_ring_v.append(bm.verts.new(Vector((px, py, 0.08))))
    for i in range(segs):
        i2 = (i + 1) % segs
        ff = bm.faces.new((floor_center_v, floor_ring_v[i], floor_ring_v[i2]))
        ff.material_index = M_FIELD
        for loop in ff.loops:
            co = loop.vert.co
            u = (co.x - (TRACK_CX - 37.0)) / 74.0
            v = (co.y + 71.0) / 142.0
            loop[uv_layer].uv = (max(0.0, min(1.0, u)), max(0.0, min(1.0, v)))

    # --- 2. Continuous Wraparound Stadium Bowl + Outer Podium Skirt (Z = -2.40 m!) ---
    inner_toe_v = []
    inner_top_v = []
    tier_top_v = []
    back_top_v = []
    back_bot_v = []
    skirt_bot_v = []
    ts = []

    for i in range(segs):
        t = i / segs
        ts.append(t)
        has_can, tier_h, tier_d, back_h = bowl_profile_at_s(t)
        ix, iy, nx, ny = oval_point(t, 1.2)
        ox, oy, _, _ = oval_point(t, 1.2 + tier_d)
        bx, by, _, _ = oval_point(t, 1.2 + tier_d + 1.8)

        inner_toe_v.append(bm.verts.new(Vector((ix, iy, 0.08))))
        inner_top_v.append(bm.verts.new(Vector((ix, iy, 1.25))))
        tier_top_v.append(bm.verts.new(Vector((ox, oy, tier_h))))
        back_top_v.append(bm.verts.new(Vector((bx, by, back_h))))
        back_bot_v.append(bm.verts.new(Vector((bx, by, 0.0))))
        skirt_bot_v.append(bm.verts.new(Vector((bx, by, -2.40))))

    for i in range(segs):
        i2 = (i + 1) % segs
        u0, u1 = (i / segs) * 8.0, ((i + 1) / segs) * 8.0
        fu0, fu1 = (i / segs) * 14.0, ((i + 1) / segs) * 14.0

        # Inner trackside low retaining wall
        f_toe = bm.faces.new((inner_toe_v[i], inner_toe_v[i2], inner_top_v[i2], inner_top_v[i]))
        f_toe.material_index = M_WHITE
        for loop in f_toe.loops:
            loop[uv_layer].uv = (0.5, 0.5)

        # Stepped royal-blue seating tier slope!
        f_seat = bm.faces.new((inner_top_v[i], inner_top_v[i2], tier_top_v[i2], tier_top_v[i]))
        f_seat.material_index = M_SEATS
        for loop, uv in zip(f_seat.loops, [(u0, 0.0), (u1, 0.0), (u1, 1.0), (u0, 1.0)]):
            loop[uv_layer].uv = uv

        # Top concrete walkway / parapet rim
        f_rim = bm.faces.new((tier_top_v[i], tier_top_v[i2], back_top_v[i2], back_top_v[i]))
        f_rim.material_index = M_WHITE
        for loop in f_rim.loops:
            loop[uv_layer].uv = (0.5, 0.5)

        # Exterior facade wall (textured concourse bays + concrete fins!)
        f_ext = bm.faces.new((back_bot_v[i], back_bot_v[i2], back_top_v[i2], back_top_v[i]))
        f_ext.material_index = M_FACADE
        for loop, uv in zip(f_ext.loops, [(fu0, 0.0), (fu1, 0.0), (fu1, 1.0), (fu0, 1.0)]):
            loop[uv_layer].uv = uv

        # Buried concrete skirt down to Z = -2.40 m so zero gaps on Querétaro DEM slope!
        f_sk = bm.faces.new((skirt_bot_v[i], skirt_bot_v[i2], back_bot_v[i2], back_bot_v[i]))
        f_sk.material_index = M_WHITE
        for loop in f_sk.loops:
            loop[uv_layer].uv = (0.5, 0.5)

    # --- 3. Concrete Apron Pad under entire bowl (Z = -2.40 m..0.02 m, seals oval perimeter cleanly!) ---
    apron_top = []
    apron_bot = []
    for i in range(segs):
        t = i / segs
        _, _, tier_d, _ = bowl_profile_at_s(t)
        ax, ay, _, _ = oval_point(t, 1.2 + tier_d + 2.0)
        apron_top.append(bm.verts.new(Vector((ax, ay, 0.02))))
        apron_bot.append(bm.verts.new(Vector((ax, ay, -2.40))))
    # Cap apron bottom cleanly
    c_top = bm.verts.new(Vector((TRACK_CX, 0.0, 0.02)))
    for i in range(segs):
        i2 = (i + 1) % segs
        f_ap = bm.faces.new((c_top, apron_top[i], apron_top[i2]))
        f_ap.material_index = M_WHITE
        for loop in f_ap.loops:
            loop[uv_layer].uv = (0.5, 0.5)

    # --- 4. Sleek Arched White Canopy Roof + Steel Ribs over Main Corregidora Grandstand (-X)! ---
    can_segs = 18
    t_start, t_end = 0.455, 0.745
    c_front_top, c_back_top, c_front_bot, c_back_bot = [], [], [], []
    for k in range(can_segs + 1):
        tk = t_start + (t_end - t_start) * (k / can_segs)
        _, tier_h, tier_d, back_h = bowl_profile_at_s(tk)
        # Canopy overhangs forward over the upper two-thirds of the Corregidora bowl!
        fx, fy, _, _ = oval_point(tk, 1.2 + tier_d * 0.25)
        bx, by, _, _ = oval_point(tk, 1.2 + tier_d + 2.4)
        z_front = tier_h + 4.4
        z_back = back_h + 3.0
        c_front_top.append(bm.verts.new(Vector((fx, fy, z_front + 0.55))))
        c_back_top.append(bm.verts.new(Vector((bx, by, z_back + 0.55))))
        c_front_bot.append(bm.verts.new(Vector((fx, fy, z_front))))
        c_back_bot.append(bm.verts.new(Vector((bx, by, z_back))))

    for k in range(can_segs):
        for quad in (
            (c_front_top[k], c_front_top[k + 1], c_back_top[k + 1], c_back_top[k]),
            (c_back_bot[k], c_back_bot[k + 1], c_front_bot[k + 1], c_front_bot[k]),
            (c_front_bot[k], c_front_bot[k + 1], c_front_top[k + 1], c_front_top[k]),
            (c_back_top[k], c_back_top[k + 1], c_back_bot[k + 1], c_back_bot[k]),
        ):
            f = bm.faces.new(quad)
            f.material_index = M_WHITE
            for loop in f.loops:
                loop[uv_layer].uv = (0.5, 0.5)

    # Structural roof support columns & cantilevered ribs every 2 segments
    for k in range(0, can_segs + 1, 2):
        tk = t_start + (t_end - t_start) * (k / can_segs)
        _, tier_h, tier_d, back_h = bowl_profile_at_s(tk)
        px, py, nx, ny = oval_point(tk, 1.2 + tier_d + 0.8)
        fx, fy, _, _ = oval_point(tk, 1.2 + tier_d * 0.25)
        # Vertical rear steel pillar
        ret = bmesh.ops.create_cube(bm, size=1.0)
        for v in ret["verts"]:
            v.co = Vector((v.co.x * 0.7 + px, v.co.y * 0.7 + py, (v.co.z + 0.5) * (back_h + 3.2)))
        tag_faces(ret["verts"], M_STEEL)
        # Cantilever roof rib beam
        p0 = Vector((px, py, back_h + 2.85))
        p1 = Vector((fx, fy, tier_h + 4.25))
        mid = (p0 + p1) * 0.5
        dvec = p1 - p0
        up = dvec.normalized()
        side = up.cross(Vector((0, 0, 1))).normalized()
        perp = side.cross(up).normalized()
        ret_r = bmesh.ops.create_cube(bm, size=1.0)
        for v in ret_r["verts"]:
            v.co = mid + up * (v.co.z * dvec.length) + side * (v.co.x * 0.55) + perp * (v.co.y * 0.85)
        tag_faces(ret_r["verts"], M_STEEL)

    # --- 5. VIP Press Box tucked cleanly forward under canopy + Flush Curved Concourse Glow ---
    ret_pb = bmesh.ops.create_cube(bm, size=1.0)
    for v in ret_pb["verts"]:
        v.co = Vector((v.co.x * 3.8 + (TRACK_CX - R_TRACK_OUT - 12.6), v.co.y * 26.0, v.co.z * 2.4 + 12.2))
    tag_faces(ret_pb["verts"], M_GLOW, lambda f: [setattr(lp[uv_layer], "uv", (0.5, 0.5)) for lp in f.loops])

    # Slim dark frame strip under press box
    ret_pbf = bmesh.ops.create_cube(bm, size=1.0)
    for v in ret_pbf["verts"]:
        v.co = Vector((v.co.x * 4.2 + (TRACK_CX - R_TRACK_OUT - 12.6), v.co.y * 26.8, v.co.z * 0.45 + 10.9))
    tag_faces(ret_pbf["verts"], M_STEEL)

    # Flush glowing curved concourse window ribbon wrapping smoothly along Corregidora facade!
    glow_segs = 10
    tg0, tg1 = 0.50, 0.70
    gb_v, gt_v = [], []
    for k in range(glow_segs + 1):
        tk = tg0 + (tg1 - tg0) * (k / glow_segs)
        _, _, tier_d, _ = bowl_profile_at_s(tk)
        gx, gy, _, _ = oval_point(tk, 1.2 + tier_d + 1.88)
        gb_v.append(bm.verts.new(Vector((gx, gy, 4.9))))
        gt_v.append(bm.verts.new(Vector((gx, gy, 7.1))))
    for k in range(glow_segs):
        fg = bm.faces.new((gb_v[k], gb_v[k + 1], gt_v[k + 1], gt_v[k]))
        fg.material_index = M_GLOW
        for lp, (u, w) in zip(fg.loops, [(k * 1.0, 0.0), ((k + 1) * 1.0, 0.0), ((k + 1) * 1.0, 1.0), (k * 1.0, 1.0)]):
            lp[uv_layer].uv = (u, w)

    # Brick NW corner pavilion tucked cleanly outside bowl curve (matches 2.46.01!)
    ret_br = bmesh.ops.create_cube(bm, size=1.0)
    for v in ret_br["verts"]:
        v.co = Vector((v.co.x * 7.0 + (TRACK_CX - R_TRACK_OUT - 14.5), v.co.y * 12.0 + 57.0, (v.co.z + 0.5) * 7.6))
    tag_faces(ret_br["verts"], M_BRICK)
    ret_brc = bmesh.ops.create_cube(bm, size=1.0)
    for v in ret_brc["verts"]:
        v.co = Vector((v.co.x * 7.8 + (TRACK_CX - R_TRACK_OUT - 14.5), v.co.y * 12.8 + 57.0, v.co.z * 0.5 + 7.85))
    tag_faces(ret_brc["verts"], M_WHITE)

    # --- 6. Soccer Goal Frames on Pitch ---
    for sgn in (-1.0, 1.0):
        gy = sgn * 41.0
        # Two goalposts + crossbar
        for gx in (-3.6, 3.6):
            ret_p = bmesh.ops.create_cube(bm, size=1.0)
            for v in ret_p["verts"]:
                v.co = Vector((v.co.x * 0.25 + (TRACK_CX + gx), v.co.y * 0.25 + gy, (v.co.z + 0.5) * 2.45))
            tag_faces(ret_p["verts"], M_WHITE)
        ret_cb = bmesh.ops.create_cube(bm, size=1.0)
        for v in ret_cb["verts"]:
            v.co = Vector((v.co.x * 7.45 + TRACK_CX, v.co.y * 0.25 + gy, v.co.z * 0.25 + 2.45))
        tag_faces(ret_cb["verts"], M_WHITE)

    # --- 7. 4 Tall Floodlight Masts at Outer Bowl Corners (Mat_StadiumLights emissive!) ---
    mast_specs = [
        (TRACK_CX - 48.0,  58.0, -0.58),
        (TRACK_CX - 48.0, -58.0, -2.56),
        (TRACK_CX + 38.0,  56.0,  0.58),
        (TRACK_CX + 38.0, -56.0,  2.56),
    ]
    for mx, my, yaw in mast_specs:
        # Tapered steel mast pole from -2.40 m up to 29.5 m!
        ret_m = bmesh.ops.create_cone(
            bm, cap_ends=True, cap_tris=False, segments=8,
            radius1=0.72, radius2=0.38, depth=31.9,
        )
        for v in ret_m["verts"]:
            v.co = Vector((v.co.x + mx, v.co.y + my, v.co.z + 13.55))
        tag_faces(ret_m["verts"], M_STEEL)

        # Angled glowing floodlight array bank facing center of soccer pitch!
        to_center = Vector((TRACK_CX - mx, -my, 0.0)).normalized()
        side = Vector((-to_center.y, to_center.x, 0.0))
        ret_l = bmesh.ops.create_cube(bm, size=1.0)
        for v in ret_l["verts"]:
            local = side * (v.co.x * 5.8) + to_center * (v.co.y * 1.1) + Vector((0, 0, v.co.z * 3.0))
            v.co = Vector((mx, my, 30.2)) + local
        tag_faces(ret_l["verts"], M_LIGHTS)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new("Estadio_Olimpico_Mesh")
    bm.to_mesh(mesh)
    bm.free()

    # Keep sharp creases crisp on roof/walls while keeping oval curves clean
    obj = bpy.data.objects.new("Estadio_Olimpico", mesh)
    for m in mats:
        obj.data.materials.append(m)
    bpy.context.collection.objects.link(obj)

    bpy.context.view_layer.update()
    mesh.calc_loop_triangles()
    total_tris = len(mesh.loop_triangles)

    min_b = Vector((1e9, 1e9, 1e9))
    max_b = Vector((-1e9, -1e9, -1e9))
    for corner in obj.bound_box:
        wc = obj.matrix_world @ Vector(corner)
        min_b.x = min(min_b.x, wc.x)
        min_b.y = min(min_b.y, wc.y)
        min_b.z = min(min_b.z, wc.z)
        max_b.x = max(max_b.x, wc.x)
        max_b.y = max(max_b.y, wc.y)
        max_b.z = max(max_b.z, wc.z)

    gltf_min = Vector((min_b.x, min_b.z, -max_b.y))
    gltf_max = Vector((max_b.x, max_b.z, -min_b.y))
    size_b = max_b - min_b
    print(f"[estadio_olimpico.glb] Tris={total_tris} | Size WxLxH={size_b.x:.2f} x {size_b.y:.2f} x {size_b.z:.2f} m")
    print(f"[estadio_olimpico.glb] glTF Y-up bbox: min=({gltf_min.x:.2f},{gltf_min.y:.2f},{gltf_min.z:.2f}) max=({gltf_max.x:.2f},{gltf_max.y:.2f},{gltf_max.z:.2f})")
    print(f"[estadio_olimpico.glb] Materials: {[m.name for m in mats]}")

    glb_path = os.path.join(OUT_MODELS_DIR, "estadio_olimpico.glb")
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj

    bpy.ops.export_scene.gltf(
        filepath=glb_path,
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=True,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
    )
    glb_size = os.path.getsize(glb_path)
    print(f"[estadio_olimpico.glb] Exported {glb_path} ({glb_size:,} bytes = {glb_size/1024:.1f} KB)")

    save_png(field_arr, os.path.join(PREVIEW_DIR, "estadio_field_tex.png"))
    render_previews()


def render_previews():
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE_NEXT"
    scene.render.resolution_x = 1024
    scene.render.resolution_y = 640
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.eevee.taa_render_samples = 16

    world = bpy.data.worlds.new("EstadioWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")

    bpy.ops.mesh.primitive_plane_add(size=420.0, location=(0.0, 0.0, 0.0))
    ground = bpy.context.active_object
    ground.data.materials.append(make_solid_mat("PreviewGround", (0.20, 0.19, 0.22, 1.0), roughness=0.92))

    sun_data = bpy.data.lights.new("SunKey", type="SUN")
    sun = bpy.data.objects.new("SunKey", sun_data)
    bpy.context.collection.objects.link(sun)

    cam_data = bpy.data.cameras.new("PreviewCam")
    cam_data.lens = 32.0
    cam_data.clip_end = 1000.0
    cam = bpy.data.objects.new("PreviewCam", cam_data)
    bpy.context.collection.objects.link(cam)
    scene.camera = cam

    views = [
        # Bright golden-day aerial matching Photo 2.59.43 (looking from SE/NE over Dome toward Corregidora!)
        (
            "estadio_aerial",
            Vector((115.0, -105.0, 92.0)),
            Vector((-4.0, 0.0, 4.0)),
            (0.55, 0.64, 0.78, 1.0), 1.0,
            (1.0, 0.94, 0.84), 3.4, (math.radians(48), math.radians(12), math.radians(-125)),
        ),
        # Corregidora / SW street-level 3/4 view showing white exterior facade, roof canopy & curved bowl
        (
            "estadio_corregidora",
            Vector((-125.0, -78.0, 28.0)),
            Vector((-18.0, 0.0, 8.0)),
            (0.45, 0.50, 0.66, 1.0), 1.0,
            (1.0, 0.90, 0.76), 3.0, (math.radians(58), math.radians(8), math.radians(-62)),
        ),
        # Dramatic dusk/sunset view showing glowing concourse windows & floodlight masts!
        (
            "estadio_dusk",
            Vector((88.0, 96.0, 46.0)),
            Vector((-8.0, -8.0, 6.0)),
            (0.18, 0.14, 0.28, 1.0), 0.75,
            (1.0, 0.62, 0.38), 1.6, (math.radians(74), math.radians(10), math.radians(135)),
        ),
    ]
    for label, pos, target, sky_col, sky_str, sun_col, sun_en, sun_rot in views:
        bg.inputs["Color"].default_value = sky_col
        bg.inputs["Strength"].default_value = sky_str
        sun_data.color = sun_col
        sun_data.energy = sun_en
        sun.rotation_euler = sun_rot
        cam.location = pos
        cam.rotation_euler = (target - pos).to_track_quat("-Z", "Y").to_euler()
        out_path = os.path.join(PREVIEW_DIR, f"{label}.png")
        scene.render.filepath = out_path
        bpy.ops.render.render(write_still=True)
        print(f"Rendered {out_path}")


if __name__ == "__main__":
    build_estadio()
    print("ESTADIO OLIMPICO BUILT SUCCESSFULLY.")
