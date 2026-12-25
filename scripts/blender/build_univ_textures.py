#!/usr/bin/env python3
"""Prepare resized/stylized 512px textures for Av. Universidad Blender hero assets.

Run with system python having PIL + numpy (Blender 4.5 bundled Python omits PIL):
    /opt/anaconda3/bin/python3 scripts/blender/build_univ_textures.py
Outputs into refs/pbr_kit/blender_512/ (gitignored).
"""
from __future__ import annotations

from pathlib import Path
import numpy as np
from PIL import Image, ImageFilter

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "refs" / "pbr_kit"
OUT = SRC / "blender_512"


def dilate_rgb_into_transparent(rgba: np.ndarray, iterations: int = 8) -> np.ndarray:
    """Propagate edge leaf colors into alpha=0 pixels to prevent white/black halos."""
    out = rgba.copy().astype(np.float32)
    alpha = out[:, :, 3]
    mask = alpha > 16
    rgb = out[:, :, :3]
    rgb[~mask] = 0.0

    for _ in range(iterations):
        if mask.all():
            break
        # 4-neighbor + diagonal average from valid pixels
        acc = np.zeros_like(rgb)
        cnt = np.zeros(mask.shape, dtype=np.float32)
        for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1), (-1, -1), (-1, 1), (1, -1), (1, 1)):
            sm = np.roll(np.roll(mask, dy, axis=0), dx, axis=1)
            sr = np.roll(np.roll(rgb, dy, axis=0), dx, axis=1)
            # Prevent wrap-around bleeding across edges
            if dy == -1:
                sm[-1, :] = False
            elif dy == 1:
                sm[0, :] = False
            if dx == -1:
                sm[:, -1] = False
            elif dx == 1:
                sm[:, 0] = False
            acc[sm] += sr[sm]
            cnt[sm] += 1.0
        fill = (~mask) & (cnt > 0)
        if not fill.any():
            break
        rgb[fill] = acc[fill] / cnt[fill, None]
        mask[fill] = True

    out[:, :, :3] = np.clip(rgb, 0, 255)
    return out.astype(np.uint8)


def fbm_noise(h: int, w: int, seed: int, octaves: tuple[int, ...] = (4, 8, 16, 32, 64)) -> np.ndarray:
    rng = np.random.default_rng(seed)
    acc = np.zeros((h, w), dtype=np.float32)
    weight = 1.0
    wsum = 0.0
    for freq in octaves:
        gh = max(2, freq)
        gw = max(2, int(round(freq * (w / h))))
        grid = rng.random((gh, gw), dtype=np.float32)
        # Seamless tileable upsample via PIL after wrapping 1 pixel
        im = Image.fromarray((grid * 255.0).astype(np.uint8), mode="L")
        up = np.asarray(im.resize((w, h), Image.BICUBIC), dtype=np.float32) / 255.0
        acc += up * weight
        wsum += weight
        weight *= 0.52
    return acc / max(wsum, 1e-6)


def make_encalado_bark(
    base_img: Image.Image,
    out_path: Path,
    tint_rgb: tuple[float, float, float],
    brightness: float,
    lime_band: float = 0.27,
    seed: int = 11,
) -> None:
    """Create a 512x512 bark atlas where bottom ~27% (v=0..0.27) is lime-whitewashed.

    In UV space: v=0 is bottom (PIL row H-1), v=1 is top (PIL row 0).
    Upper region (v=0.35..1.0) is clean furrowed bark reusable for branches.
    """
    sz = 512
    im = base_img.convert("RGB").resize((sz, sz), Image.LANCZOS)
    arr = np.asarray(im, dtype=np.float32) / 255.0

    # Mildly enhance furrow contrast and apply species tint
    lum = (arr[:, :, 0] * 0.299 + arr[:, :, 1] * 0.587 + arr[:, :, 2] * 0.114)[:, :, None]
    arr = (lum + (arr - lum) * 0.85) * np.array(tint_rgb, dtype=np.float32)[None, None, :] * brightness
    arr = np.clip(arr, 0.0, 1.0)

    # Coordinate grid: v=0 bottom, v=1 top
    yy, xx = np.mgrid[0:sz, 0:sz]
    v = 1.0 - (yy / float(sz - 1))
    u = xx / float(sz - 1)

    n1 = fbm_noise(sz, sz, seed=seed, octaves=(6, 12, 24, 48))
    n2 = fbm_noise(sz, sz, seed=seed + 7, octaves=(12, 32, 64))

    # Irregular natural brush edge at lime_band with subtle bark streaking
    edge_h = lime_band + 0.048 * (n1 - 0.5) + 0.022 * (n2 - 0.5) + 0.008 * np.sin(u * 2.0 * np.pi * 3.0)
    paint_mask = np.clip((edge_h - v) / 0.018 + 0.5, 0.0, 1.0)

    # Slight bark peeking through deep dark crevices and very bottom soil splash
    crevice = np.clip((lum[:, :, 0] - 0.14) / 0.20, 0.0, 1.0)
    paint_mask *= 0.72 + 0.28 * crevice

    # Chalky warm off-white lime paint ("encalado"), slightly dirtier/earthier right at ground
    dirt = np.clip((0.065 - v) / 0.065, 0.0, 1.0)
    lime_col = np.zeros_like(arr)
    lime_col[:, :, 0] = 0.86 + 0.08 * (n2 - 0.5) - 0.28 * dirt
    lime_col[:, :, 1] = 0.84 + 0.08 * (n2 - 0.5) - 0.30 * dirt
    lime_col[:, :, 2] = 0.78 + 0.07 * (n2 - 0.5) - 0.32 * dirt

    # Keep subtle bark relief visible under thin limewash
    lime_col *= 0.84 + 0.26 * lum[:, :, 0:1]

    out = arr * (1.0 - paint_mask[:, :, None]) + lime_col * paint_mask[:, :, None]
    out_u8 = (np.clip(out, 0.0, 1.0) * 255.0).astype(np.uint8)
    Image.fromarray(out_u8, mode="RGB").save(out_path, format="JPEG", quality=80, optimize=True)


def make_bark_normal(src_path: Path, out_path: Path, size: int = 256) -> None:
    im = Image.open(src_path).convert("RGB").resize((size, size), Image.LANCZOS)
    im.save(out_path, format="JPEG", quality=78, optimize=True)


def make_willow_leaves(src_path: Path, out_path: Path) -> None:
    """Enrich willow hanging strands and layer a darker back curtain for lushness."""
    base = Image.open(src_path).convert("RGBA").resize((512, 512), Image.LANCZOS)
    base_arr = np.asarray(base, dtype=np.float32)

    # Layer a slightly shifted darker rear strand curtain so mid-distance mipmaps hold rich volume
    h, w, _ = base_arr.shape
    a_front = base_arr[:, :, 3] / 255.0
    shifted = np.roll(base_arr, shift=17, axis=1)
    shifted = np.roll(shifted, shift=-10, axis=0)
    shifted[:10, :, 3] = 0.0
    # Softly thicken leaves by 1px via MaxFilter so delicate willow tips stay crisp at distance
    a_thick = np.asarray(Image.fromarray((a_front * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(3)), dtype=np.float32) / 255.0
    a_back = np.asarray(Image.fromarray((shifted[:, :, 3]).astype(np.uint8)).filter(ImageFilter.MaxFilter(3)), dtype=np.float32) / 255.0
    a_back *= 0.92
    a_f = np.clip(a_front * 0.55 + a_thick * 0.45, 0.0, 1.0)

    rgb_front = base_arr[:, :, :3] / 255.0
    rgb_back = shifted[:, :, :3] / 255.0
    use_front = (a_f > 0.35).astype(np.float32)
    a = np.maximum(a_f, a_back)
    rgb = rgb_back * (1.0 - use_front[:, :, None]) + rgb_front * use_front[:, :, None]

    yy, xx = np.mgrid[0:h, 0:w]
    v_top = 1.0 - (yy / float(h - 1))  # 1 at top (branch attachment), 0 at dangling tip
    u = xx / float(w - 1)
    n = fbm_noise(h, w, seed=41, octaves=(6, 12, 24))

    # Separate leaves from twigs (leaves brighter olive, twigs browner olive)
    is_leaf = np.clip((rgb[:, :, 1] - rgb[:, :, 0] - 0.04) / 0.14, 0.0, 1.0)

    # Color palette matching publimetro_rio_queretaro_arbolado.jpg weeping willows
    col_tip = np.array([0.46, 0.58, 0.23], dtype=np.float32)   # sunlit yellow-olive hanging tips
    col_mid = np.array([0.27, 0.43, 0.18], dtype=np.float32)   # classic sabino sage green
    col_top = np.array([0.14, 0.25, 0.11], dtype=np.float32)   # shaded upper interior
    stem_col = np.array([0.24, 0.22, 0.14], dtype=np.float32)  # slender olive-brown twig

    # Gradient from deeper top to sunlit fluttering tips + depth dimming on rear layer
    t = np.clip(v_top * 0.80 + 0.24 * (n - 0.5), 0.0, 1.0)
    leaf_col = np.where(
        (t < 0.5)[:, :, None],
        col_tip * (1.0 - (t * 2.0)[:, :, None]) + col_mid * (t * 2.0)[:, :, None],
        col_mid * (1.0 - ((t - 0.5) * 2.0)[:, :, None]) + col_top * ((t - 0.5) * 2.0)[:, :, None],
    )
    strand_var = 0.86 + 0.26 * np.sin(u * 2.0 * np.pi * 11.0 + 0.7) * 0.5 + 0.14 * (n - 0.5)
    leaf_col *= strand_var[:, :, None]
    # Darken rear layered strands slightly for painterly depth!
    depth_mul = 0.74 + 0.26 * use_front[:, :, None]
    leaf_col *= depth_mul

    out_rgb = stem_col * (1.0 - is_leaf[:, :, None]) + (0.85 * leaf_col + 0.15 * rgb) * is_leaf[:, :, None]
    out_a = np.clip((a - 0.16) / 0.48, 0.0, 1.0)

    out = np.dstack([np.clip(out_rgb, 0, 1) * 255.0, out_a * 255.0]).astype(np.uint8)
    out = dilate_rgb_into_transparent(out, iterations=12)
    Image.fromarray(out, mode="RGBA").save(out_path, format="PNG", optimize=True)


def make_laurel_leaves(src_path: Path, out_path: Path) -> None:
    """Enrich laurel/ficus cluster card with soft stylized painterly shading."""
    rgba = np.asarray(Image.open(src_path).convert("RGBA").resize((512, 512), Image.LANCZOS), dtype=np.float32)
    h, w, _ = rgba.shape
    a = rgba[:, :, 3] / 255.0
    rgb = rgba[:, :, :3] / 255.0

    yy, xx = np.mgrid[0:h, 0:w]
    cy, cx = (h - 1) * 0.48, (w - 1) * 0.50
    v_up = 1.0 - (yy / float(h - 1))
    dist = np.sqrt(((yy - cy) / (h * 0.48)) ** 2 + ((xx - cx) / (w * 0.48)) ** 2)
    n = fbm_noise(h, w, seed=73, octaves=(6, 12, 24, 48))

    # Original white leaf veins stand out as pale pixels (high luminance, low chroma)
    lum = rgb[:, :, 0] * 0.299 + rgb[:, :, 1] * 0.587 + rgb[:, :, 2] * 0.114
    chroma = rgb.max(axis=2) - rgb.min(axis=2)
    is_brown_twig = np.clip((rgb[:, :, 0] - rgb[:, :, 1] + 0.03) / 0.09, 0.0, 1.0)
    is_vein = np.clip((lum - 0.52) / 0.22, 0.0, 1.0) * np.clip((0.28 - chroma) / 0.18, 0.0, 1.0)

    # Rich Querétaro laurel/ficus greens (matching oem_ciclovia_arbolada.webp)
    sunlit = np.clip(v_up * 0.72 + (1.0 - np.clip(dist, 0.0, 1.0)) * 0.25 + 0.26 * (n - 0.5), 0.0, 1.0)
    deep_g = np.array([0.11, 0.23, 0.10], dtype=np.float32)
    mid_g = np.array([0.23, 0.40, 0.15], dtype=np.float32)
    top_g = np.array([0.41, 0.56, 0.21], dtype=np.float32)

    leaf_col = np.where(
        (sunlit < 0.5)[:, :, None],
        deep_g * (1.0 - (sunlit * 2.0)[:, :, None]) + mid_g * (sunlit * 2.0)[:, :, None],
        mid_g * (1.0 - ((sunlit - 0.5) * 2.0)[:, :, None]) + top_g * ((sunlit - 0.5) * 2.0)[:, :, None],
    )
    # Softly re-blend original tonal steps so individual overlapping leaves pop!
    leaf_col *= 0.72 + 0.62 * np.clip(lum, 0.08, 0.68)[:, :, None]
    # Replace harsh white vein stripes with subtle soft light-green midribs
    vein_col = leaf_col * 1.25 + np.array([0.04, 0.06, 0.01], dtype=np.float32)
    leaf_col = leaf_col * (1.0 - is_vein[:, :, None] * 0.72) + vein_col * (is_vein[:, :, None] * 0.72)

    twig_col = np.array([0.24, 0.17, 0.12], dtype=np.float32)
    out_rgb = leaf_col * (1.0 - is_brown_twig[:, :, None]) + twig_col * is_brown_twig[:, :, None]
    out_a = np.clip((a - 0.18) / 0.52, 0.0, 1.0)

    out = np.dstack([np.clip(out_rgb, 0, 1) * 255.0, out_a * 255.0]).astype(np.uint8)
    out = dilate_rgb_into_transparent(out, iterations=12)
    Image.fromarray(out, mode="RGBA").save(out_path, format="PNG", optimize=True)


def make_jacaranda_blossoms(src_path: Path, out_path: Path) -> None:
    """Create vibrant lavender-violet Querétaro Jacaranda blossom cluster card."""
    rgba = np.asarray(Image.open(src_path).convert("RGBA").resize((512, 512), Image.LANCZOS), dtype=np.float32)
    h, w, _ = rgba.shape
    a = rgba[:, :, 3] / 255.0
    rgb = rgba[:, :, :3] / 255.0

    yy, xx = np.mgrid[0:h, 0:w]
    v_up = 1.0 - (yy / float(h - 1))
    n1 = fbm_noise(h, w, seed=103, octaves=(6, 12, 24, 48))
    n2 = fbm_noise(h, w, seed=131, octaves=(16, 32, 64))

    lum = rgb[:, :, 0] * 0.299 + rgb[:, :, 1] * 0.587 + rgb[:, :, 2] * 0.114
    is_brown_twig = np.clip((rgb[:, :, 0] - rgb[:, :, 1] + 0.03) / 0.09, 0.0, 1.0)

    # Rich royal violet base -> vibrant jacaranda purple -> sunlit lilac-lavender tips
    sunlit = np.clip(v_up * 0.68 + 0.36 * (n1 - 0.45) + 0.20 * (n2 - 0.5), 0.0, 1.0)
    deep_p = np.array([0.28, 0.19, 0.50], dtype=np.float32)
    mid_p = np.array([0.50, 0.35, 0.80], dtype=np.float32)
    top_p = np.array([0.78, 0.61, 0.96], dtype=np.float32)

    petal = np.where(
        (sunlit < 0.5)[:, :, None],
        deep_p * (1.0 - (sunlit * 2.0)[:, :, None]) + mid_p * (sunlit * 2.0)[:, :, None],
        mid_p * (1.0 - ((sunlit - 0.5) * 2.0)[:, :, None]) + top_p * ((sunlit - 0.5) * 2.0)[:, :, None],
    )
    petal *= 0.80 + 0.50 * np.clip(lum, 0.14, 0.72)[:, :, None]

    # Delicate blossom stipple brightness variation (no blobby grey-green spots)
    rng = np.random.default_rng(149)
    fine = rng.uniform(0.90, 1.12, size=(h // 4, w // 4)).astype(np.float32)
    fine_up = np.asarray(Image.fromarray((np.clip((fine - 0.85) / 0.32, 0, 1) * 255).astype(np.uint8)).resize((w, h), Image.BILINEAR), dtype=np.float32) / 255.0
    out_rgb = petal * (0.90 + 0.22 * fine_up[:, :, None])

    twig_col = np.array([0.24, 0.18, 0.15], dtype=np.float32)
    out_rgb = out_rgb * (1.0 - is_brown_twig[:, :, None]) + twig_col * is_brown_twig[:, :, None]

    # Slightly fluffier softer cutout by dilating alpha gently with petal stipple
    a_soft = np.asarray(Image.fromarray((a * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(3)), dtype=np.float32) / 255.0
    out_a = np.clip(((a * 0.65 + a_soft * 0.35) - 0.18) / 0.50, 0.0, 1.0)

    out = np.dstack([np.clip(out_rgb, 0, 1) * 255.0, out_a * 255.0]).astype(np.uint8)
    out = dilate_rgb_into_transparent(out, iterations=12)
    Image.fromarray(out, mode="RGBA").save(out_path, format="PNG", optimize=True)


def make_bench_wood(out_path: Path) -> None:
    """Warm weathered hardwood plank diffuse texture (512x256)."""
    w, h = 512, 256
    n_grain = fbm_noise(h, w, seed=211, octaves=(4, 16, 48, 96))
    n_fine = fbm_noise(h, w, seed=223, octaves=(8, 32, 64))
    yy, xx = np.mgrid[0:h, 0:w]
    u = xx / float(w)
    v = yy / float(h)
    grain = 0.5 + 0.5 * np.sin((v * 20.0 + n_grain * 1.15 + np.sin(u * 2.0 * np.pi) * 0.18) * np.pi)
    wear = fbm_noise(h, w, seed=229, octaves=(4, 8, 16))

    dark_w = np.array([0.31, 0.19, 0.10], dtype=np.float32)
    mid_w = np.array([0.48, 0.30, 0.16], dtype=np.float32)
    warm_w = np.array([0.60, 0.39, 0.22], dtype=np.float32)
    t = np.clip(0.28 * grain + 0.48 * wear + 0.24 * n_fine, 0.0, 1.0)
    col = np.where(
        (t < 0.5)[:, :, None],
        dark_w * (1.0 - (t * 2.0)[:, :, None]) + mid_w * (t * 2.0)[:, :, None],
        mid_w * (1.0 - ((t - 0.5) * 2.0)[:, :, None]) + warm_w * ((t - 0.5) * 2.0)[:, :, None],
    )
    Image.fromarray((np.clip(col, 0, 1) * 255).astype(np.uint8), mode="RGB").save(
        out_path, format="JPEG", quality=80, optimize=True
    )


def make_bollard_concrete(out_path: Path) -> None:
    """Pale warm grey cast-stone concrete with subtle weathering gradient at base."""
    w, h = 256, 256
    n1 = fbm_noise(h, w, seed=307, octaves=(6, 12, 24, 48))
    n2 = fbm_noise(h, w, seed=313, octaves=(24, 48, 96))
    yy, _ = np.mgrid[0:h, 0:w]
    v = 1.0 - (yy / float(h - 1))  # 0 at bottom, 1 at top

    base_dirt = np.clip((0.22 - v) / 0.22, 0.0, 1.0) * (0.6 + 0.4 * n1)
    top_sun = np.clip((v - 0.68) / 0.32, 0.0, 1.0)

    col = np.zeros((h, w, 3), dtype=np.float32)
    col[:, :, 0] = 0.72 + 0.08 * (n1 - 0.5) + 0.04 * (n2 - 0.5) - 0.20 * base_dirt + 0.05 * top_sun
    col[:, :, 1] = 0.71 + 0.08 * (n1 - 0.5) + 0.04 * (n2 - 0.5) - 0.19 * base_dirt + 0.05 * top_sun
    col[:, :, 2] = 0.68 + 0.07 * (n1 - 0.5) + 0.04 * (n2 - 0.5) - 0.20 * base_dirt + 0.04 * top_sun
    Image.fromarray((np.clip(col, 0, 1) * 255).astype(np.uint8), mode="RGB").save(
        out_path, format="JPEG", quality=80, optimize=True
    )


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    bark_src = Image.open(SRC / "bark_willow" / "bark_willow_diffuse_1k.jpg")
    make_encalado_bark(bark_src, OUT / "bark_willow_encalado.jpg", (0.95, 0.90, 0.84), 1.15, lime_band=0.26, seed=11)
    make_encalado_bark(bark_src, OUT / "bark_laurel_encalado.jpg", (1.06, 1.04, 0.98), 1.55, lime_band=0.28, seed=29)
    make_bark_normal(SRC / "bark_willow" / "bark_willow_nor_gl_1k.jpg", OUT / "bark_normal_256.jpg", size=256)
    make_willow_leaves(SRC / "generated" / "leaf_cluster_willow_512.png", OUT / "leaf_willow_512.png")
    make_laurel_leaves(SRC / "generated" / "leaf_cluster_laurel_512.png", OUT / "leaf_laurel_512.png")
    make_jacaranda_blossoms(SRC / "generated" / "leaf_cluster_laurel_512.png", OUT / "leaf_jacaranda_512.png")
    make_bench_wood(OUT / "bench_wood_512.jpg")
    make_bollard_concrete(OUT / "bollard_concrete_256.jpg")

    total = 0
    for p in sorted(OUT.iterdir()):
        sz = p.stat().st_size
        total += sz
        print(f"  {p.name:28s} {sz:8,d} bytes")
    print(f"TOTAL blender_512: {total:,d} bytes")


if __name__ == "__main__":
    main()
