"""
Blender 5.3+ Hero 3D Asset Builder for Vibe Moto — Sakura Pink Electric Wand Massager ("AV棒").

Builds:
  - art/weapons/wand.blend          : Clean Blender source scene (weapon meshes + packed LCD texture)
  - public/models/weapon_wand.glb   : Game-ready glTF 2.0 binary asset (<350 KB, 3k-12k tris, standard PBR)
  - art/weapons/wand_preview.png    : 800x800 studio beauty render for visual QA

Coordinate & Scale Convention (Exported glTF / Three.js Y-up space):
  - Origin (0, 0, 0) at grip center (mid-lower handle)
  - Extends vertically along +Y from ~ -0.220 (handle bottom) to +0.560 (dome tip), length ~0.780
  - Front face (glowing cyan LCD screen, chrome power button, ribbed slider) faces +Z in glTF (-Y in Blender)
  - Distinct child node `wandHead` pivoted at (0, +0.340, 0) in glTF (top of flexible accordion neck)
    so Three.js can vibrate/wiggle the dome head at high frequency during attack swings.

Run:
  /opt/homebrew/bin/blender --background --python scripts/create_wand_weapon_blender.py
"""

import json
import math
import os
import struct
import tempfile
import zlib
import bpy
import bmesh
from mathutils import Euler, Matrix, Vector

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BLEND_OUT = os.path.join(REPO_ROOT, "art", "weapons", "wand.blend")
PREVIEW_OUT = os.path.join(REPO_ROOT, "art", "weapons", "wand_preview.png")
GLB_OUT = os.path.join(REPO_ROOT, "public", "models", "weapon_wand.glb")

# Key vertical landmarks (Blender Z == glTF Y)
Z_HANDLE_BOT = -0.220
Z_HANDLE_TOP = 0.270
Z_NECK_BOT = 0.266
Z_NECK_TOP = 0.342
Z_HEAD_PIVOT = 0.340  # Exact pivot of `wandHead` at top of accordion neck
Z_DOME_TIP = 0.560


def srgb_to_lin(c: float) -> float:
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_rgba(hex_val: int, alpha: float = 1.0) -> tuple[float, float, float, float]:
    r = ((hex_val >> 16) & 0xFF) / 255.0
    g = ((hex_val >> 8) & 0xFF) / 255.0
    b = (hex_val & 0xFF) / 255.0
    return (srgb_to_lin(r), srgb_to_lin(g), srgb_to_lin(b), alpha)


def clamp(v: float, lo: float, hi: float) -> float:
    return lo if v < lo else (hi if v > hi else v)


def smoothstep(edge0: float, edge1: float, x: float) -> float:
    t = clamp((x - edge0) / (edge1 - edge0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_pbr_mat(
    name: str,
    hex_color: int,
    metallic: float = 0.0,
    roughness: float = 0.4,
    coat_weight: float = 0.0,
    coat_roughness: float = 0.12,
    specular_ior: float = 0.5,
    emission_hex: int | None = None,
    emission_strength: float = 0.0,
) -> bpy.types.Material:
    mat = bpy.data.materials.new(name=name)
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    rgba = hex_rgba(hex_color)
    if bsdf:
        bsdf.inputs["Base Color"].default_value = rgba
        bsdf.inputs["Metallic"].default_value = metallic
        bsdf.inputs["Roughness"].default_value = roughness
        if "Specular IOR Level" in bsdf.inputs:
            bsdf.inputs["Specular IOR Level"].default_value = specular_ior
        if "Coat Weight" in bsdf.inputs:
            bsdf.inputs["Coat Weight"].default_value = coat_weight
        if "Coat Roughness" in bsdf.inputs:
            bsdf.inputs["Coat Roughness"].default_value = coat_roughness
        if emission_hex is not None and emission_strength > 0.0:
            bsdf.inputs["Emission Color"].default_value = hex_rgba(emission_hex)
            bsdf.inputs["Emission Strength"].default_value = emission_strength
    mat.diffuse_color = rgba
    return mat


def _write_rgb_png(path: str, width: int, height: int, rgb_top_down: bytearray):
    """Writes a standard 8-bit RGB PNG using Python stdlib zlib+struct (zero external deps)."""
    def chunk(tag: bytes, data: bytes) -> bytes:
        crc = zlib.crc32(tag + data) & 0xFFFFFFFF
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", crc)

    raw = bytearray()
    stride = width * 3
    for y in range(height):
        raw.append(0)  # Filter type 0 (None)
        row_start = y * stride
        raw.extend(rgb_top_down[row_start : row_start + stride])

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    png = (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", ihdr)
        + chunk(b"IDAT", zlib.compress(bytes(raw), level=9))
        + chunk(b"IEND", b"")
    )
    with open(path, "wb") as f:
        f.write(png)


def create_lcd_texture_image(name: str = "wand_lcd_tex", width: int = 256, height: int = 320) -> bpy.types.Image:
    """
    Procedurally paints a crisp backlit cyan digital LCD screen texture matching the reference photo:
      - Bright luminous cyan backlight (#5ce1ff) with soft bezel-edge vignette & glass highlight
      - Dark navy-teal 7-segment numerals "7.5"
      - Frequency wave / pulse mode icons + ascending intensity bars + battery glyph
    Encoded to genuine PNG and packed into Blender & embedded into GLB.
    """
    # Float RGB buffer in top-down order (y_top=0 is top edge of LCD)
    buf = [0.0] * (width * height * 3)

    def set_px(x: int, y_top: int, r: float, g: float, b: float):
        if 0 <= x < width and 0 <= y_top < height:
            idx = (y_top * width + x) * 3
            buf[idx] = clamp(r, 0.0, 1.0)
            buf[idx + 1] = clamp(g, 0.0, 1.0)
            buf[idx + 2] = clamp(b, 0.0, 1.0)

    def blend_px(x: int, y_top: int, r: float, g: float, b: float, a: float):
        if 0 <= x < width and 0 <= y_top < height:
            idx = (y_top * width + x) * 3
            inv = 1.0 - a
            buf[idx] = clamp(buf[idx] * inv + r * a, 0.0, 1.0)
            buf[idx + 1] = clamp(buf[idx + 1] * inv + g * a, 0.0, 1.0)
            buf[idx + 2] = clamp(buf[idx + 2] * inv + b * a, 0.0, 1.0)

    def fill_rect(x0: int, y0: int, x1: int, y1: int, col: tuple[float, float, float], alpha: float = 1.0):
        for y in range(max(0, y0), min(height, y1)):
            for x in range(max(0, x0), min(width, x1)):
                if alpha >= 0.999:
                    set_px(x, y, col[0], col[1], col[2])
                else:
                    blend_px(x, y, col[0], col[1], col[2], alpha)

    def fill_circle(cx: float, cy: float, rad: float, col: tuple[float, float, float], alpha: float = 1.0):
        x0 = int(math.floor(cx - rad - 1))
        x1 = int(math.ceil(cx + rad + 1))
        y0 = int(math.floor(cy - rad - 1))
        y1 = int(math.ceil(cy + rad + 1))
        for y in range(max(0, y0), min(height, y1)):
            for x in range(max(0, x0), min(width, x1)):
                d = math.hypot(x + 0.5 - cx, y + 0.5 - cy)
                if d <= rad + 0.8:
                    aa = clamp(rad + 0.8 - d, 0.0, 1.0) * alpha
                    blend_px(x, y, col[0], col[1], col[2], aa)

    def stroke_ring(cx: float, cy: float, r_in: float, r_out: float, col: tuple[float, float, float], alpha: float = 1.0):
        x0 = int(math.floor(cx - r_out - 1))
        x1 = int(math.ceil(cx + r_out + 1))
        y0 = int(math.floor(cy - r_out - 1))
        y1 = int(math.ceil(cy + r_out + 1))
        for y in range(max(0, y0), min(height, y1)):
            for x in range(max(0, x0), min(width, x1)):
                d = math.hypot(x + 0.5 - cx, y + 0.5 - cy)
                if r_in - 0.8 <= d <= r_out + 0.8:
                    aa_out = clamp(r_out + 0.8 - d, 0.0, 1.0)
                    aa_in = clamp(d - (r_in - 0.8), 0.0, 1.0)
                    blend_px(x, y, col[0], col[1], col[2], aa_out * aa_in * alpha)

    # 1. Luminous cyan LCD backlight background with soft inner bezel shadow & subtle diagonal glass sheen
    for y in range(height):
        v = y / max(1, height - 1)
        for x in range(width):
            u = x / max(1, width - 1)
            # Radial center glow (brighter cyan #6ceeff center, richer #34c7f2 perimeter)
            dx = (u - 0.50) * 1.9
            dy = (v - 0.48) * 1.9
            r2 = clamp(dx * dx + dy * dy, 0.0, 1.2)
            glow = 1.0 - 0.30 * r2

            # Crisp recessed edge shadow from bezel frame
            edge_dist = min(u, 1.0 - u, v, 1.0 - v)
            bezel_sh = 0.60 + 0.40 * smoothstep(0.0, 0.09, edge_dist)

            # Subtle LCD micro-grid texture
            grid = 0.985 if (x % 4 == 0 or y % 4 == 0) else 1.0

            # Base bright cyan (#5ce1ff -> sRGB 0.36, 0.88, 1.0)
            cr = (0.28 + 0.16 * glow) * bezel_sh * grid
            cg = (0.78 + 0.17 * glow) * bezel_sh * grid
            cb = (0.94 + 0.06 * glow) * bezel_sh * grid

            # Soft diagonal glass reflection band
            diag = abs((u * 0.85 + v * 0.55) - 0.52)
            sheen = (1.0 - smoothstep(0.0, 0.14, diag)) * 0.14 * bezel_sh
            set_px(x, y, cr + sheen, cg + sheen * 0.9, cb + sheen * 0.8)

    # Outer dark inner-frame hairline border (like recessed LCD glass edge)
    frame_col = (0.14, 0.48, 0.64)
    fill_rect(0, 0, width, 10, frame_col, 0.55)
    fill_rect(0, height - 10, width, height, frame_col, 0.55)
    fill_rect(0, 0, 10, height, frame_col, 0.55)
    fill_rect(width - 10, 0, width, height, frame_col, 0.55)

    # Colors for LCD segments
    seg_dark = (0.04, 0.22, 0.36)   # Active crisp dark navy-teal LCD ink
    seg_ghost = (0.22, 0.64, 0.80)  # Unlit ghost LCD segment

    # 2. Seven-segment digit drawer (classic LCD beveled segments)
    # Segments: a(top), b(tr), c(br), d(bot), e(bl), f(tl), g(mid)
    DIGIT_MAP = {
        "0": "abcdef",
        "1": "bc",
        "2": "abged",
        "3": "abgcd",
        "4": "fgbc",
        "5": "afgcd",
        "6": "afgcde",
        "7": "abc",
        "8": "abcdefg",
        "9": "abfgcd",
    }

    def draw_7seg(ox: int, oy: int, w: int, h: int, t: int, ch: str):
        active = DIGIT_MAP.get(ch, "")
        half = h // 2
        pad = max(2, t // 4)
        segs = {
            "a": (ox + pad, oy, ox + w - pad, oy + t),
            "g": (ox + pad, oy + half - t // 2, ox + w - pad, oy + half + (t - t // 2)),
            "d": (ox + pad, oy + h - t, ox + w - pad, oy + h),
            "f": (ox, oy + pad, ox + t, oy + half - pad // 2),
            "b": (ox + w - t, oy + pad, ox + w, oy + half - pad // 2),
            "e": (ox, oy + half + pad // 2, ox + t, oy + h - pad),
            "c": (ox + w - t, oy + half + pad // 2, ox + w, oy + h - pad),
        }
        for key, (x0, y0, x1, y1) in segs.items():
            if key in active:
                fill_rect(x0, y0, x1, y1, seg_dark, 0.92)
            else:
                fill_rect(x0, y0, x1, y1, seg_ghost, 0.25)

    # Top status bar: thin divider + battery icon (top-left) + "MAX" / frequency badge (top-right)
    fill_rect(22, 54, width - 22, 57, seg_dark, 0.45)

    # Battery icon top-left
    fill_rect(26, 26, 72, 46, seg_dark, 0.80)
    fill_rect(30, 30, 68, 42, (0.36, 0.85, 0.98), 1.0)
    fill_rect(72, 31, 77, 41, seg_dark, 0.80)
    # 3 charge bars inside battery
    for bi in range(3):
        bx = 33 + bi * 11
        fill_rect(bx, 32, bx + 8, 40, seg_dark, 0.88)

    # Pulse / wave dots top-right
    for di in range(4):
        fill_circle(172 + di * 15, 36, 4.5, seg_dark, 0.82 if di < 3 else 0.30)

    # Main hero readout: "7.5" centered nicely in upper-middle LCD (just like the photo!)
    draw_7seg(42, 74, 68, 118, 14, "7")
    fill_circle(127, 184, 8.0, seg_dark, 0.94)  # Decimal point
    draw_7seg(144, 74, 68, 118, 14, "5")

    # Subtle horizontal separator below main readout
    fill_rect(22, 206, width - 22, 209, seg_dark, 0.40)

    # Bottom-left: circular vibration / wave mode emblem (like the round icon in the photo)
    stroke_ring(64, 258, 22, 28, seg_dark, 0.82)
    stroke_ring(64, 258, 10, 15, seg_dark, 0.72)
    fill_circle(64, 258, 5.0, seg_dark, 0.88)

    # Bottom-right: 6 ascending intensity power bars (matching digital frequency/speed meter)
    for i in range(6):
        bx0 = 114 + i * 19
        bx1 = bx0 + 13
        bh = 16 + i * 9
        by1 = 286
        by0 = by1 - bh
        if i < 5:
            fill_rect(bx0, by0, bx1, by1, seg_dark, 0.88)
        else:
            fill_rect(bx0, by0, bx1, by1, seg_ghost, 0.38)

    rgb_bytes = bytearray(int(clamp(v, 0.0, 1.0) * 255.0 + 0.5) for v in buf)
    tmp_path = os.path.join(tempfile.gettempdir(), f"{name}.png")
    _write_rgb_png(tmp_path, width, height, rgb_bytes)

    packed_img = bpy.data.images.load(tmp_path)
    packed_img.name = name
    packed_img.colorspace_settings.name = "sRGB"
    packed_img.pack()
    try:
        os.remove(tmp_path)
    except OSError:
        pass
    return packed_img


def make_lcd_screen_mat(img: bpy.types.Image) -> bpy.types.Material:
    mat = bpy.data.materials.new(name="wand_lcd_cyan_glow")
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = img
    tex.interpolation = "Linear"
    tex.extension = "EXTEND"

    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Emission Color"])
    bsdf.inputs["Emission Strength"].default_value = 1.25
    bsdf.inputs["Metallic"].default_value = 0.0
    bsdf.inputs["Roughness"].default_value = 0.14
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = 0.45
    if "Coat Roughness" in bsdf.inputs:
        bsdf.inputs["Coat Roughness"].default_value = 0.08
    mat.diffuse_color = hex_rgba(0x5CE1FF)
    return mat


# -----------------------------------------------------------------------------
# Handle Surface Parametric Function (shared so LCD, button & slider hug it!)
# -----------------------------------------------------------------------------
HANDLE_PROFILE_PTS = [
    # (z, radius) from bottom cap (-0.220) to top shoulder (+0.270)
    (-0.220, 0.0000),
    (-0.2185, 0.0085),
    (-0.2145, 0.0155),
    (-0.2075, 0.0215),
    (-0.1970, 0.0258),
    (-0.1800, 0.0288),
    (-0.1500, 0.0320),
    (-0.1100, 0.0355),
    (-0.0650, 0.0390),
    (-0.0200, 0.0418),
    (0.0000, 0.0430),   # Grip center (diameter ~0.086, swells to 0.096 upper)
    (0.0350, 0.0450),
    (0.0750, 0.0468),
    (0.1150, 0.0478),
    (0.1550, 0.0482),   # Max handle diameter ~0.0964
    (0.1950, 0.0474),
    (0.2220, 0.0450),
    (0.2420, 0.0405),
    (0.2560, 0.0342),
    (0.2650, 0.0278),
    (0.2700, 0.0218),
]


def eval_handle_radius(z: float) -> float:
    pts = HANDLE_PROFILE_PTS
    if z <= pts[0][0]:
        return pts[0][1]
    if z >= pts[-1][0]:
        return pts[-1][1]
    for i in range(len(pts) - 1):
        z0, r0 = pts[i]
        z1, r1 = pts[i + 1]
        if z0 <= z <= z1:
            t = (z - z0) / (z1 - z0)
            # Smooth Hermite interpolation for silky handle silhouette
            ts = t * t * (3.0 - 2.0 * t)
            return r0 + (r1 - r0) * ts
    return pts[-1][1]


def eval_handle_xy(z: float, theta: float) -> tuple[float, float]:
    """
    Evaluates (x, y) on the handle shell at height z and azimuth theta.
    Front face is at theta = -pi/2 (cos=0, sin=-1 -> -Y in Blender == +Z in glTF).
    Includes subtle ergonomic ovality & gentle front-panel flattening around the controls.
    """
    r = eval_handle_radius(z)
    rx = r * 1.015
    ry = r * 0.965
    x = math.cos(theta) * rx
    y = math.sin(theta) * ry

    # Gentle ergonomic flattening on the front (-Y) control panel zone (z in [0.00, 0.215])
    if y < 0.0 and r > 0.015:
        z_mask = smoothstep(-0.01, 0.035, z) * (1.0 - smoothstep(0.195, 0.235, z))
        front_cos = clamp(-math.sin(theta), 0.0, 1.0)
        flat_mask = (front_cos ** 2.4) * z_mask
        # Slightly flatten front surface by ~6% so LCD & buttons seat flush
        y *= 1.0 - 0.062 * flat_mask

    return x, y


def handle_front_y_and_normal(x: float, z: float) -> tuple[float, Vector]:
    """Computes front (-Y) surface y coordinate and outward normal at given (x, z)."""
    r = max(eval_handle_radius(z), 0.001)
    rx = r * 1.015
    cx = clamp(x / rx, -0.96, 0.96)
    # Front face has sin(theta) < 0, so theta in [-pi, 0]
    theta = -math.acos(cx)
    px, py = eval_handle_xy(z, theta)

    # Numerical tangent for smooth surface normal
    eps = 0.0015
    theta_r = -math.acos(clamp((x + eps) / rx, -0.98, 0.98))
    theta_l = -math.acos(clamp((x - eps) / rx, -0.98, 0.98))
    xr, yr = eval_handle_xy(z, theta_r)
    xl, yl = eval_handle_xy(z, theta_l)
    tx = Vector((xr - xl, yr - yl, 0.0))

    r_u = max(eval_handle_radius(z + eps), 0.001)
    r_d = max(eval_handle_radius(z - eps), 0.001)
    tu = -math.acos(clamp(x / (r_u * 1.015), -0.98, 0.98))
    td = -math.acos(clamp(x / (r_d * 1.015), -0.98, 0.98))
    xu, yu = eval_handle_xy(z + eps, tu)
    xd, yd = eval_handle_xy(z - eps, td)
    tz = Vector((xu - xd, yu - yd, 2.0 * eps))

    # tx points +X, tz points +Z -> tz x tx points -Y (outward front normal!)
    n = tz.cross(tx)
    if n.length_squared < 1e-10:
        n = Vector((0.0, -1.0, 0.0))
    else:
        n.normalize()
    return py, n


def create_mesh_object(name: str, bm: bmesh.types.BMesh, mats: list[bpy.types.Material], location=(0.0, 0.0, 0.0)) -> bpy.types.Object:
    mesh = bpy.data.meshes.new(name + "_mesh")
    bm.normal_update()
    bm.to_mesh(mesh)
    bm.free()

    for m in mats:
        mesh.materials.append(m)

    # Smooth shade polygons by default (sharp edges/creases preserved by tight bevel loops)
    for p in mesh.polygons:
        p.use_smooth = True

    obj = bpy.data.objects.new(name, mesh)
    obj.location = Vector(location)
    bpy.context.collection.objects.link(obj)
    return obj


# -----------------------------------------------------------------------------
# Part 1: Sculpted Sakura-Pink Ergonomic Handle (`wandHandle`)
# -----------------------------------------------------------------------------
def build_wand_handle(
    m_body: bpy.types.Material,
    m_seam: bpy.types.Material,
    m_grip: bpy.types.Material,
    m_dark_port: bpy.types.Material,
) -> bpy.types.Object:
    bm = bmesh.new()
    segs = 36

    # Dense Z sampling with an explicit crisp shell parting seam at z = 0.122 (just below LCD)
    z_levels = [
        -0.2192, -0.2170, -0.2120, -0.2040, -0.1930, -0.1780,
        -0.1600, -0.1420, -0.1240, -0.1060, -0.0880, -0.0680,
        -0.0450, -0.0200, 0.0000, 0.0250, 0.0500, 0.0750, 0.0980,
        # Crisp recessed shell seam line right below LCD screen
        0.1195, 0.1210, 0.1222, 0.1234, 0.1249,
        0.1450, 0.1700, 0.1950, 0.2160, 0.2330, 0.2460, 0.2565, 0.2645, 0.2695,
    ]
    seam_rings = {20, 21, 22}  # Indices inside the crisp seam recess

    rings: list[list[bmesh.types.BMVert]] = []
    for ri, z in enumerate(z_levels):
        ring_verts = []
        # Subtle recessed shell seam indent at z ~ 0.1222
        indent = 1.0
        if ri == 21:
            indent = 0.976
        elif ri in (20, 22):
            indent = 0.992

        for si in range(segs):
            theta = (si / segs) * 2.0 * math.pi
            x, y = eval_handle_xy(z, theta)
            v = bm.verts.new((x * indent, y * indent, z))
            ring_verts.append(v)
        rings.append(ring_verts)

    # Bottom cap pole & top cap pole
    v_bot = bm.verts.new((0.0, 0.0, Z_HANDLE_BOT))
    v_top = bm.verts.new((0.0, 0.0, Z_HANDLE_TOP))

    # Bottom fan
    for si in range(segs):
        sn = (si + 1) % segs
        f = bm.faces.new((v_bot, rings[0][sn], rings[0][si]))
        f.material_index = 0

    # Side quads
    for ri in range(len(rings) - 1):
        mat_idx = 1 if (ri in seam_rings and (ri + 1) in seam_rings) else 0
        for si in range(segs):
            sn = (si + 1) % segs
            f = bm.faces.new((rings[ri][si], rings[ri][sn], rings[ri + 1][sn], rings[ri + 1][si]))
            f.material_index = mat_idx

    # Top fan (tucked inside accordion neck)
    for si in range(segs):
        sn = (si + 1) % segs
        f = bm.faces.new((rings[-1][si], rings[-1][sn], v_top))
        f.material_index = 0

    # Subtle micro-textured chevron/dot grip band on lower ergonomic grip (z in [-0.165, -0.095])
    # Matching the delicate tactile grip texture visible on the lower third of the handle in the photo!
    grip_rows = 5
    grip_cols = 18
    for row in range(grip_rows):
        gz = -0.162 + row * 0.0155
        phase = (row % 2) * (math.pi / grip_cols)
        for col in range(grip_cols):
            theta = (col / grip_cols) * 2.0 * math.pi + phase
            gx, gy = eval_handle_xy(gz, theta)
            # Outward radial direction
            n = Vector((gx, gy, 0.0)).normalized()
            t = Vector((-n.y, n.x, 0.0))
            u = Vector((0.0, 0.0, 1.0))
            # Tiny softly-raised diamond tactile bump (0.75mm proud)
            c = Vector((gx, gy, gz))
            p_out = c + n * 0.00085
            hw = 0.0028
            hh = 0.0042
            v0 = bm.verts.new(c + t * hw)
            v1 = bm.verts.new(c + u * hh)
            v2 = bm.verts.new(c - t * hw)
            v3 = bm.verts.new(c - u * hh)
            vp = bm.verts.new(p_out)
            for a, b in ((v0, v1), (v1, v2), (v2, v3), (v3, v0)):
                f = bm.faces.new((a, b, vp))
                f.material_index = 2

    # Tiny realistic DC charging pinhole recess at very bottom pole
    ret = bmesh.ops.create_cone(
        bm,
        cap_ends=True,
        cap_tris=False,
        segments=16,
        radius1=0.0042,
        radius2=0.0042,
        depth=0.0025,
        matrix=Matrix.Translation((0.0, 0.0, Z_HANDLE_BOT + 0.0006)),
    )
    for v in ret["verts"]:
        for f in v.link_faces:
            f.material_index = 3

    return create_mesh_object("wandHandle", bm, [m_body, m_seam, m_grip, m_dark_port])


# -----------------------------------------------------------------------------
# Part 2: Curved Recessed Silver/Pearl Bezel + Glowing Cyan LCD (`wandLcd`)
# -----------------------------------------------------------------------------
def build_wand_lcd(
    m_bezel: bpy.types.Material,
    m_inner_rim: bpy.types.Material,
    m_screen: bpy.types.Material,
) -> bpy.types.Object:
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")

    # Screen dimensions on curved upper front face (matches reference photo proportions)
    z0, z1 = 0.134, 0.204   # height = 0.070
    w_outer = 0.0255        # total bezel width = 0.051
    w_inner = 0.0212        # lit cyan LCD width = 0.0424
    z_in0, z_in1 = z0 + 0.0045, z1 - 0.0045  # lit cyan LCD height = 0.061

    # 1. Build curved glowing cyan LCD screen grid with clean UVs (u: -X -> +X, v: bottom -> top)
    nu, nv = 10, 10
    grid: list[list[bmesh.types.BMVert]] = []
    for iv in range(nv + 1):
        vf = iv / nv
        z = z_in0 + (z_in1 - z_in0) * vf
        row = []
        for iu in range(nu + 1):
            uf = iu / nu
            x = -w_inner + (2.0 * w_inner) * uf
            sy, n = handle_front_y_and_normal(x, z)
            # Sit 1.4mm proud of base handle inside the 2.4mm bezel frame
            p = Vector((x, sy, z)) + n * 0.0016
            row.append(bm.verts.new(p))
        grid.append(row)

    for iv in range(nv):
        for iu in range(nu):
            v00 = grid[iv][iu]
            v10 = grid[iv][iu + 1]
            v11 = grid[iv + 1][iu + 1]
            v01 = grid[iv + 1][iu]
            # Winding so normal faces -Y (outward toward viewer in +Z glTF)
            f = bm.faces.new((v00, v10, v11, v01))
            f.material_index = 2
            u0, u1 = iu / nu, (iu + 1) / nu
            v0, v1 = iv / nv, (iv + 1) / nv
            uvs = [(u0, v0), (u1, v0), (u1, v1), (u0, v1)]
            for loop, uv in zip(f.loops, uvs):
                loop[uv_layer].uv = uv

    # 2. Build sleek curved silver/pearl metallic rectangular bezel frame wrapping the LCD screen
    # Closed perimeter loop traced counter-clockwise around the LCD window
    def rect_perimeter_pts(hw: float, za: float, zb: float, steps_x: int = 8, steps_z: int = 8):
        pts = []
        # Bottom edge: left -> right
        for i in range(steps_x):
            t = i / steps_x
            pts.append((-hw + 2.0 * hw * t, za))
        # Right edge: bottom -> top
        for i in range(steps_z):
            t = i / steps_z
            pts.append((hw, za + (zb - za) * t))
        # Top edge: right -> left
        for i in range(steps_x):
            t = i / steps_x
            pts.append((hw - 2.0 * hw * t, zb))
        # Left edge: top -> bottom
        for i in range(steps_z):
            t = i / steps_z
            pts.append((-hw, zb - (zb - za) * t))
        return pts

    # 4 concentric bezel profile rings:
    #   ring 0: outer skirt tucked into handle (-0.0012 offset)
    #   ring 1: outer beveled lip (+0.0028 proud)
    #   ring 2: inner top lip (+0.0029 proud)
    #   ring 3: inner recess wall meeting LCD glass (+0.0014)
    profile_specs = [
        (w_outer + 0.0012, z0 - 0.0012, z1 + 0.0012, -0.0015),
        (w_outer,          z0,          z1,           0.0027),
        (w_inner + 0.0005, z_in0 - 0.0005, z_in1 + 0.0005, 0.0028),
        (w_inner - 0.0002, z_in0 + 0.0002, z_in1 - 0.0002, 0.0013),
    ]

    bezel_rings: list[list[bmesh.types.BMVert]] = []
    for hw, za, zb, lift in profile_specs:
        ring = []
        for px, pz in rect_perimeter_pts(hw, za, zb, 10, 10):
            sy, n = handle_front_y_and_normal(px, pz)
            p = Vector((px, sy, pz)) + n * lift
            ring.append(bm.verts.new(p))
        bezel_rings.append(ring)

    n_perim = len(bezel_rings[0])
    for ri in range(len(bezel_rings) - 1):
        mat_idx = 1 if ri == 2 else 0  # Inner vertical wall slightly darker pearl-silver
        for i in range(n_perim):
            inext = (i + 1) % n_perim
            f = bm.faces.new((
                bezel_rings[ri][i],
                bezel_rings[ri][inext],
                bezel_rings[ri + 1][inext],
                bezel_rings[ri + 1][i],
            ))
            f.material_index = mat_idx

    return create_mesh_object("wandLcd", bm, [m_bezel, m_inner_rim, m_screen])


# -----------------------------------------------------------------------------
# Part 3: Metallic Chrome Circular Power Button (`wandPowerBtn`)
# -----------------------------------------------------------------------------
def build_wand_power_btn(
    m_recess: bpy.types.Material,
    m_chrome: bpy.types.Material,
    m_icon_dark: bpy.types.Material,
) -> bpy.types.Object:
    bm = bmesh.new()

    zc = 0.095
    sy, n = handle_front_y_and_normal(0.0, zc)
    center = Vector((0.0, sy, zc))

    # Local basis aligned to surface normal (local +Z along outward normal n)
    z_axis = n.normalized()
    x_axis = Vector((1.0, 0.0, 0.0))
    y_axis = z_axis.cross(x_axis).normalized()
    x_axis = y_axis.cross(z_axis).normalized()
    basis = Matrix((
        (x_axis.x, y_axis.x, z_axis.x, center.x),
        (x_axis.y, y_axis.y, z_axis.y, center.y),
        (x_axis.z, y_axis.z, z_axis.z, center.z),
        (0.0,      0.0,      0.0,      1.0),
    ))

    def add_lathe_rings(profile: list[tuple[float, float]], segs: int, mat_idx: int, cap_top: bool = False):
        rings = []
        for r, h in profile:
            ring = []
            for s in range(segs):
                a = (s / segs) * 2.0 * math.pi
                p = basis @ Vector((math.cos(a) * r, math.sin(a) * r, h))
                ring.append(bm.verts.new(p))
            rings.append(ring)
        for ri in range(len(rings) - 1):
            for s in range(segs):
                sn = (s + 1) % segs
                f = bm.faces.new((rings[ri][s], rings[ri][sn], rings[ri + 1][sn], rings[ri + 1][s]))
                f.material_index = mat_idx
        if cap_top:
            c_v = bm.verts.new(basis @ Vector((0.0, 0.0, profile[-1][1])))
            for s in range(segs):
                sn = (s + 1) % segs
                f = bm.faces.new((rings[-1][s], rings[-1][sn], c_v))
                f.material_index = mat_idx

    # 1. Outer recessed dark gunmetal collar ring
    add_lathe_rings(
        [
            (0.0118, -0.0022),
            (0.0114, 0.0014),
            (0.0102, 0.0018),
            (0.0096, 0.0005),
        ],
        segs=28,
        mat_idx=0,
    )

    # 2. Shiny metallic chrome circular button (beveled rim + gently domed tactile face)
    add_lathe_rings(
        [
            (0.0094, 0.0002),
            (0.0094, 0.0024),
            (0.0085, 0.0033),
            (0.0060, 0.0030),
            (0.0028, 0.0028),
        ],
        segs=28,
        mat_idx=1,
        cap_top=True,
    )

    # 3. Crisp engraved dark power symbol (broken ring + top vertical bar) on button face
    arc_segs = 18
    r_in, r_out = 0.0034, 0.0046
    h_base, h_top = 0.0027, 0.0034
    start_a = math.radians(130)
    end_a = math.radians(410)
    arc_rings = []
    for i in range(arc_segs + 1):
        a = start_a + (end_a - start_a) * (i / arc_segs)
        ca, sa = math.cos(a), math.sin(a)
        v_ib = bm.verts.new(basis @ Vector((ca * r_in, sa * r_in, h_base)))
        v_ob = bm.verts.new(basis @ Vector((ca * r_out, sa * r_out, h_base)))
        v_ot = bm.verts.new(basis @ Vector((ca * r_out, sa * r_out, h_top)))
        v_it = bm.verts.new(basis @ Vector((ca * r_in, sa * r_in, h_top)))
        arc_rings.append((v_ib, v_ob, v_ot, v_it))
    for i in range(arc_segs):
        a0, a1, a2, a3 = arc_rings[i]
        b0, b1, b2, b3 = arc_rings[i + 1]
        for quad in ((a1, b1, b2, a2), (a2, b2, b3, a3), (a3, b3, b0, a0)):
            f = bm.faces.new(quad)
            f.material_index = 2
    # Cap arc ends
    f = bm.faces.new((arc_rings[0][0], arc_rings[0][1], arc_rings[0][2], arc_rings[0][3]))
    f.material_index = 2
    f = bm.faces.new((arc_rings[-1][3], arc_rings[-1][2], arc_rings[-1][1], arc_rings[-1][0]))
    f.material_index = 2

    # Vertical power bar at top of icon (+Y in local button basis points upward along handle!)
    ret = bmesh.ops.create_cube(
        bm,
        size=1.0,
        matrix=basis @ Matrix.Translation((0.0, 0.0033, 0.00315)) @ Matrix.Diagonal((0.0014, 0.0044, 0.0008, 1.0)),
    )
    for v in ret["verts"]:
        for f in v.link_faces:
            f.material_index = 2

    return create_mesh_object("wandPowerBtn", bm, [m_recess, m_chrome, m_icon_dark])


# -----------------------------------------------------------------------------
# Part 4: Recessed Slot & Ribbed Rose-Pink Thumb Slider (`wandSlider`)
# -----------------------------------------------------------------------------
def build_wand_slider(
    m_slot: bpy.types.Material,
    m_rim: bpy.types.Material,
    m_slider: bpy.types.Material,
) -> bpy.types.Object:
    bm = bmesh.new()

    zc = 0.044
    sy, n = handle_front_y_and_normal(0.0, zc)
    center = Vector((0.0, sy, zc))
    z_axis = n.normalized()
    x_axis = Vector((1.0, 0.0, 0.0))
    y_axis = z_axis.cross(x_axis).normalized()
    x_axis = y_axis.cross(z_axis).normalized()
    basis = Matrix((
        (x_axis.x, y_axis.x, z_axis.x, center.x),
        (x_axis.y, y_axis.y, z_axis.y, center.y),
        (x_axis.z, y_axis.z, z_axis.z, center.z),
        (0.0,      0.0,      0.0,      1.0),
    ))

    def pill_loop(rx: float, half_straight: float, segs_arc: int = 10) -> list[tuple[float, float]]:
        pts = []
        # Top semicircle
        for i in range(segs_arc + 1):
            a = (i / segs_arc) * math.pi
            pts.append((math.cos(a) * rx, half_straight + math.sin(a) * rx))
        # Bottom semicircle
        for i in range(segs_arc + 1):
            a = math.pi + (i / segs_arc) * math.pi
            pts.append((math.cos(a) * rx, -half_straight + math.sin(a) * rx))
        return pts

    # 1. Outer pale-pink rim & deep rose recessed pill slot
    slot_specs = [
        (0.0094, 0.0148, -0.0020, 1),
        (0.0088, 0.0145,  0.0012, 1),
        (0.0076, 0.0138,  0.0014, 0),
        (0.0072, 0.0134, -0.0002, 0),
    ]
    slot_rings = []
    for rx, hs, h, _ in slot_specs:
        ring = [bm.verts.new(basis @ Vector((px, py, h))) for px, py in pill_loop(rx, hs, 10)]
        slot_rings.append(ring)

    n_p = len(slot_rings[0])
    for ri in range(len(slot_rings) - 1):
        mat_idx = slot_specs[ri + 1][3]
        for i in range(n_p):
            inext = (i + 1) % n_p
            f = bm.faces.new((slot_rings[ri][i], slot_rings[ri][inext], slot_rings[ri + 1][inext], slot_rings[ri + 1][i]))
            f.material_index = mat_idx

    # Floor of recessed slot
    v_floor = bm.verts.new(basis @ Vector((0.0, 0.0, -0.0002)))
    for i in range(n_p):
        inext = (i + 1) % n_p
        f = bm.faces.new((slot_rings[-1][i], slot_rings[-1][inext], v_floor))
        f.material_index = 0

    # 2. Oval rose-pink thumb slider body (shifted slightly upward in slot as if powered ON)
    slider_y_off = 0.0025
    slider_specs = [
        (0.0066, 0.0095, 0.0000),
        (0.0066, 0.0095, 0.0028),
        (0.0056, 0.0086, 0.0040),
        (0.0032, 0.0068, 0.0045),
    ]
    s_rings = []
    for rx, hs, h in slider_specs:
        ring = [bm.verts.new(basis @ Vector((px, py + slider_y_off, h))) for px, py in pill_loop(rx, hs, 8)]
        s_rings.append(ring)

    ns = len(s_rings[0])
    for ri in range(len(s_rings) - 1):
        for i in range(ns):
            inext = (i + 1) % ns
            f = bm.faces.new((s_rings[ri][i], s_rings[ri][inext], s_rings[ri + 1][inext], s_rings[ri + 1][i]))
            f.material_index = 2

    v_s_top = bm.verts.new(basis @ Vector((0.0, slider_y_off, 0.0046)))
    for i in range(ns):
        inext = (i + 1) % ns
        f = bm.faces.new((s_rings[-1][i], s_rings[-1][inext], v_s_top))
        f.material_index = 2

    # 3. 7 crisp horizontal thumb grip ridges across the slider face (signature detail from photo!)
    for gi in range(7):
        gy = slider_y_off + (gi - 3.0) * 0.0031
        ret = bmesh.ops.create_cube(
            bm,
            size=1.0,
            matrix=basis @ Matrix.Translation((0.0, gy, 0.0045)) @ Matrix.Diagonal((0.0108, 0.0014, 0.0014, 1.0)),
        )
        for v in ret["verts"]:
            for f in v.link_faces:
                f.material_index = 2

    return create_mesh_object("wandSlider", bm, [m_slot, m_rim, m_slider])


# -----------------------------------------------------------------------------
# Part 5: 6-Ring Accordion-Ribbed Flexible Silicone Neck (`wandNeck`)
# -----------------------------------------------------------------------------
def build_wand_neck(
    m_neck: bpy.types.Material,
    m_neck_valley: bpy.types.Material,
) -> bpy.types.Object:
    bm = bmesh.new()
    segs = 32
    n_ribs = 6

    z0 = Z_NECK_BOT
    z1 = Z_NECK_TOP
    dz = (z1 - z0) / n_ribs

    # Build crisp accordion bellows profile: 6 full rounded ridges + deep shadow valleys
    profile: list[tuple[float, float, int]] = []  # (z, r, mat_idx)
    profile.append((z0 - 0.002, 0.0200, 1))
    for i in range(n_ribs):
        za = z0 + i * dz
        t_mid = (i + 0.5) / n_ribs
        # Very slight organic taper upward matching photo
        r_out = 0.0294 - 0.0018 * t_mid
        r_in = 0.0206 - 0.0010 * t_mid
        r_mid = 0.5 * (r_out + r_in)

        profile.append((za + dz * 0.05, r_in, 1))
        profile.append((za + dz * 0.22, r_mid + 0.0012, 0))
        profile.append((za + dz * 0.42, r_out, 0))
        profile.append((za + dz * 0.58, r_out, 0))
        profile.append((za + dz * 0.78, r_mid + 0.0012, 0))
        profile.append((za + dz * 0.95, r_in, 1))
    profile.append((z1 + 0.003, 0.0205, 1))

    rings = []
    for z, r, _ in profile:
        ring = []
        for s in range(segs):
            a = (s / segs) * 2.0 * math.pi
            ring.append(bm.verts.new((math.cos(a) * r, math.sin(a) * r, z)))
        rings.append(ring)

    for ri in range(len(rings) - 1):
        mat_idx = 1 if (profile[ri][2] == 1 and profile[ri + 1][2] == 1) else 0
        for s in range(segs):
            sn = (s + 1) % segs
            f = bm.faces.new((rings[ri][s], rings[ri][sn], rings[ri + 1][sn], rings[ri + 1][s]))
            f.material_index = mat_idx

    # Cap ends cleanly inside handle & head collar
    v_bot = bm.verts.new((0.0, 0.0, z0 - 0.002))
    v_top = bm.verts.new((0.0, 0.0, z1 + 0.003))
    for s in range(segs):
        sn = (s + 1) % segs
        f = bm.faces.new((v_bot, rings[0][sn], rings[0][s]))
        f.material_index = 1
        f = bm.faces.new((rings[-1][s], rings[-1][sn], v_top))
        f.material_index = 1

    return create_mesh_object("wandNeck", bm, [m_neck, m_neck_valley])


# -----------------------------------------------------------------------------
# Part 6: Vibrating Soft-Silicone Dome Head (`wandHead`) — Pivoted at Neck Top!
# -----------------------------------------------------------------------------
def build_wand_head(
    m_collar: bpy.types.Material,
    m_silicone: bpy.types.Material,
    m_groove: bpy.types.Material,
) -> bpy.types.Object:
    """
    Authored in local coordinates relative to pivot `(0, 0, Z_HEAD_PIVOT)` so that
    Three.js can directly wiggle/vibrate `wandHead.rotation` around the top of the flexible neck!
    World Z spans `0.340` (local `0.000`) to `0.560` (local `+0.220`), dome diameter `0.165`.
    """
    bm = bmesh.new()
    segs = 38

    # Part A: Pale-pink satin flared inner transition bell (connects neck top to underside of dome cap)
    bell_profile = [
        (-0.003, 0.0225),
        (0.002,  0.0245),
        (0.010,  0.0290),
        (0.020,  0.0365),
        (0.032,  0.0470),
        (0.044,  0.0565),
        (0.056,  0.0630),
        (0.064,  0.0630),
    ]
    b_rings = []
    for z, r in bell_profile:
        ring = [bm.verts.new((math.cos(s / segs * 2.0 * math.pi) * r, math.sin(s / segs * 2.0 * math.pi) * r, z)) for s in range(segs)]
        b_rings.append(ring)
    for ri in range(len(b_rings) - 1):
        for s in range(segs):
            sn = (s + 1) % segs
            f = bm.faces.new((b_rings[ri][s], b_rings[ri][sn], b_rings[ri + 1][sn], b_rings[ri + 1][s]))
            f.material_index = 0
    v_bbot = bm.verts.new((0.0, 0.0, -0.003))
    for s in range(segs):
        sn = (s + 1) % segs
        f = bm.faces.new((v_bbot, b_rings[0][sn], b_rings[0][s]))
        f.material_index = 0

    # Part B: Overhanging Soft-Silicone Sakura-Pink Dome Cap with Flared Skirt & 4 Grip Grooves
    # Local Z: skirt bottom at +0.036 (world 0.376), dome tip at +0.220 (world 0.560), max radius 0.0825 (dia 0.165)
    dome_profile: list[tuple[float, float, int]] = []  # (z_local, r, mat_idx)

    # Inner underside tuck + thick plush overhanging collar lip
    dome_profile.extend([
        (0.0520, 0.0580, 2),
        (0.0365, 0.0650, 2),
        (0.0310, 0.0745, 1),
        (0.0305, 0.0792, 1),
        (0.0345, 0.0822, 1),
        (0.0425, 0.0825, 1),  # Max dome skirt diameter = 0.1650!
        (0.0550, 0.0818, 1),
        (0.0660, 0.0808, 1),
    ])

    # 4 crisp circumferential grip grooves around the tapered mid-upper dome body!
    # Matching the exact 4 parallel rings in the reference photo.
    groove_zs = [0.0765, 0.0940, 0.1115, 0.1290]
    for gz in groove_zs:
        # Smooth linear-ish outer taper along groove zone (0.0805 -> 0.0755)
        t = (gz - 0.068) / (0.140 - 0.068)
        r_surf = 0.0808 - 0.0056 * t
        r_deep = r_surf - 0.0032
        dome_profile.extend([
            (gz - 0.0038, r_surf, 1),
            (gz - 0.0022, r_surf - 0.0005, 1),
            (gz - 0.0010, r_deep + 0.0004, 2),
            (gz,          r_deep,          2),
            (gz + 0.0010, r_deep + 0.0004, 2),
            (gz + 0.0022, r_surf - 0.0006, 1),
            (gz + 0.0038, r_surf - 0.0003, 1),
        ])

    # Smooth plush hemispherical dome crown rising cleanly to local Z = +0.220 (world Z = +0.560)
    z_crown_base = 0.1420
    r_crown_base = 0.0748
    h_crown = (Z_DOME_TIP - Z_HEAD_PIVOT) - z_crown_base  # 0.220 - 0.142 = 0.0780
    dome_profile.append((0.1375, 0.0752, 1))
    crown_steps = 11
    for i in range(crown_steps):
        ang = (i / crown_steps) * (math.pi * 0.5)
        # Exclude the apex (added as clean cap pole)
        r = math.cos(ang) * r_crown_base
        z = z_crown_base + math.sin(ang) * h_crown
        dome_profile.append((z, r, 1))

    d_rings = []
    for z, r, _ in dome_profile:
        ring = [bm.verts.new((math.cos(s / segs * 2.0 * math.pi) * r, math.sin(s / segs * 2.0 * math.pi) * r, z)) for s in range(segs)]
        d_rings.append(ring)

    for ri in range(len(d_rings) - 1):
        mat_idx = 2 if (dome_profile[ri][2] == 2 and dome_profile[ri + 1][2] == 2) else 1
        for s in range(segs):
            sn = (s + 1) % segs
            f = bm.faces.new((d_rings[ri][s], d_rings[ri][sn], d_rings[ri + 1][sn], d_rings[ri + 1][s]))
            f.material_index = mat_idx

    # Dome tip apex cap pole at exact local Z = +0.220 (world Z = +0.560)
    v_tip = bm.verts.new((0.0, 0.0, Z_DOME_TIP - Z_HEAD_PIVOT))
    for s in range(segs):
        sn = (s + 1) % segs
        f = bm.faces.new((d_rings[-1][s], d_rings[-1][sn], v_tip))
        f.material_index = 1

    return create_mesh_object(
        "wandHead",
        bm,
        [m_collar, m_silicone, m_groove],
        location=(0.0, 0.0, Z_HEAD_PIVOT),
    )


# -----------------------------------------------------------------------------
# GLB Binary Inspector (verifies exact exported glTF Y-up bounds & node pivots)
# -----------------------------------------------------------------------------
def inspect_exported_glb(path: str):
    size_bytes = os.path.getsize(path)
    with open(path, "rb") as f:
        magic, version, total_len = struct.unpack("<4sII", f.read(12))
        assert magic == b"glTF", f"Unexpected GLB magic: {magic}"
        chunk_len, chunk_type = struct.unpack("<I4s", f.read(8))
        assert chunk_type == b"JSON"
        gltf = json.loads(f.read(chunk_len).decode("utf-8"))

    # Compute world bounds per node (assuming translation-only / identity rotation)
    gmin = [1e9, 1e9, 1e9]
    gmax = [-1e9, -1e9, -1e9]
    total_tris = 0
    nodes_info = []
    for node in gltf.get("nodes", []):
        name = node.get("name", "<unnamed>")
        trans = node.get("translation", [0.0, 0.0, 0.0])
        rot = node.get("rotation", [0.0, 0.0, 0.0, 1.0])
        mesh_idx = node.get("mesh")
        if mesh_idx is not None:
            mesh = gltf["meshes"][mesh_idx]
            nmin = [1e9, 1e9, 1e9]
            nmax = [-1e9, -1e9, -1e9]
            ntris = 0
            for prim in mesh["primitives"]:
                pos_acc = gltf["accessors"][prim["attributes"]["POSITION"]]
                for k in range(3):
                    nmin[k] = min(nmin[k], pos_acc["min"][k] + trans[k])
                    nmax[k] = max(nmax[k], pos_acc["max"][k] + trans[k])
                idx_acc_i = prim.get("indices")
                if idx_acc_i is not None:
                    ntris += gltf["accessors"][idx_acc_i]["count"] // 3
                else:
                    ntris += pos_acc["count"] // 3
            total_tris += ntris
            for k in range(3):
                gmin[k] = min(gmin[k], nmin[k])
                gmax[k] = max(gmax[k], nmax[k])
            nodes_info.append((name, trans, rot, ntris, nmin, nmax))

    print("\n================ GLB EXPORT VERIFICATION ================")
    print(f"File       : {path}")
    print(f"File Size  : {size_bytes:,} bytes ({size_bytes / 1024:.1f} KB)")
    print(f"Total Tris : {total_tris:,}")
    print(f"glTF Bounds: X=[{gmin[0]:.4f}, {gmax[0]:.4f}] (W={gmax[0]-gmin[0]:.4f})")
    print(f"             Y=[{gmin[1]:.4f}, {gmax[1]:.4f}] (H={gmax[1]-gmin[1]:.4f})")
    print(f"             Z=[{gmin[2]:.4f}, {gmax[2]:.4f}] (D={gmax[2]-gmin[2]:.4f})")
    for name, trans, rot, ntris, nmin, nmax in nodes_info:
        print(
            f"  Node '{name:12s}': pivot={[round(v,4) for v in trans]} tris={ntris:5d} "
            f"Y=[{nmin[1]:+.3f}..{nmax[1]:+.3f}] Z=[{nmin[2]:+.3f}..{nmax[2]:+.3f}]"
        )
    print("=========================================================\n")


# -----------------------------------------------------------------------------
# Clean Studio Preview Renderer (800x800, Cycles CPU + OpenImageDenoise)
# -----------------------------------------------------------------------------
def render_studio_preview(output_path: str):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 48
    scene.cycles.use_denoising = True
    scene.render.resolution_x = 800
    scene.render.resolution_y = 800
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.filepath = output_path

    # Clean studio color management
    scene.view_settings.view_transform = "AgX" if "AgX" in [i.identifier for i in scene.view_settings.bl_rna.properties["view_transform"].enum_items] else "Filmic"
    scene.view_settings.exposure = -0.05

    # Crisp bright studio backdrop (clean soft light studio neutral like reference product photo)
    world = bpy.data.worlds.new("StudioWorld")
    scene.world = world
    wnt = world.node_tree
    bg = wnt.nodes.get("Background")
    if bg:
        bg.inputs["Color"].default_value = (0.97, 0.975, 0.985, 1.0)
        bg.inputs["Strength"].default_value = 0.88

    # Full-body angled hero product camera (frames entire wand from bottom cap to dome tip!)
    cam_data = bpy.data.cameras.new("PreviewCam")
    cam_data.lens = 60.0
    cam_obj = bpy.data.objects.new("PreviewCam", cam_data)
    bpy.context.collection.objects.link(cam_obj)
    scene.camera = cam_obj

    # Aim at exact vertical midpoint of wand (Z = +0.170) from front-right (-Y is front, +X is right)
    target = Vector((0.0, 0.0, 0.170))
    cam_pos = Vector((0.34, -1.48, 0.24))
    cam_obj.location = cam_pos
    direction = (target - cam_pos).normalized()
    # Gentle diagonal hero roll (matching reference product photo silhouette!)
    rot_quat = direction.to_track_quat("-Z", "Y")
    cam_obj.rotation_euler = rot_quat.to_euler()
    cam_obj.rotation_euler.rotate_axis("Z", math.radians(-24.0))

    # 3-Point Soft Studio Area Lighting
    def add_area_light(name: str, loc: tuple[float, float, float], energy: float, size: float, color=(1.0, 1.0, 1.0)):
        ld = bpy.data.lights.new(name=name, type="AREA")
        ld.energy = energy
        ld.size = size
        ld.color = color
        lo = bpy.data.objects.new(name=name, object_data=ld)
        lo.location = Vector(loc)
        lo.rotation_euler = (target - Vector(loc)).normalized().to_track_quat("-Z", "Y").to_euler()
        bpy.context.collection.objects.link(lo)
        return lo

    # Warm-neutral soft key light (front-left)
    add_area_light("KeyLight", (-0.90, -1.15, 0.85), energy=52.0, size=1.0, color=(1.0, 0.98, 0.96))
    # Soft fill light (front-right)
    add_area_light("FillLight", (1.00, -0.85, 0.05), energy=18.0, size=1.2, color=(0.95, 0.97, 1.0))
    # Crisp cool rim light (back-top-right) to accentuate the dome silhouette & accordion ribs
    add_area_light("RimLight", (0.65, 1.00, 0.78), energy=45.0, size=0.85, color=(0.94, 0.98, 1.0))
    # Subtle bottom bounce so the underside of the overhanging dome collar has soft readability
    add_area_light("BounceLight", (0.0, -0.55, -0.70), energy=10.0, size=0.9, color=(1.0, 0.93, 0.96))

    bpy.ops.render.render(write_still=True)
    print(f"Rendered studio preview -> {output_path}")


def main():
    clear_scene()
    os.makedirs(os.path.dirname(BLEND_OUT), exist_ok=True)
    os.makedirs(os.path.dirname(GLB_OUT), exist_ok=True)

    # -------------------------------------------------------------------------
    # Materials (Sakura Pink Hero Variant matching reference photo)
    # -------------------------------------------------------------------------
    m_handle_body = make_pbr_mat(
        "wand_handle_sakura_abs",
        0xF5A8BE,
        metallic=0.0,
        roughness=0.23,
        coat_weight=0.45,
        coat_roughness=0.10,
        specular_ior=0.55,
    )
    m_handle_seam = make_pbr_mat(
        "wand_handle_seam_rose",
        0xC8718B,
        metallic=0.0,
        roughness=0.50,
    )
    m_handle_grip = make_pbr_mat(
        "wand_handle_grip_micro",
        0xEA93AC,
        metallic=0.0,
        roughness=0.42,
        coat_weight=0.10,
    )
    m_dark_port = make_pbr_mat(
        "wand_port_dark",
        0x362830,
        metallic=0.4,
        roughness=0.45,
    )

    # LCD bezel & glowing cyan LCD screen
    m_lcd_bezel = make_pbr_mat(
        "wand_lcd_bezel_pearl_chrome",
        0xE4EAF2,
        metallic=0.78,
        roughness=0.20,
        coat_weight=0.30,
    )
    m_lcd_inner_rim = make_pbr_mat(
        "wand_lcd_inner_rim",
        0x9EAEBE,
        metallic=0.65,
        roughness=0.28,
    )
    lcd_img = create_lcd_texture_image()
    m_lcd_screen = make_lcd_screen_mat(lcd_img)

    # Chrome power button
    m_btn_recess = make_pbr_mat(
        "wand_power_recess",
        0x352830,
        metallic=0.55,
        roughness=0.35,
    )
    m_btn_chrome = make_pbr_mat(
        "wand_power_chrome",
        0xEEF3F8,
        metallic=0.92,
        roughness=0.16,
    )
    m_btn_icon = make_pbr_mat(
        "wand_power_icon_dark",
        0x261E24,
        metallic=0.45,
        roughness=0.32,
    )

    # Thumb slider switch
    m_slider_slot = make_pbr_mat(
        "wand_slider_slot_deep",
        0x8C3E57,
        metallic=0.0,
        roughness=0.55,
    )
    m_slider_rim = make_pbr_mat(
        "wand_slider_rim_pink",
        0xF2A5BC,
        metallic=0.0,
        roughness=0.28,
    )
    m_slider_thumb = make_pbr_mat(
        "wand_slider_thumb_rose",
        0xE46F90,
        metallic=0.0,
        roughness=0.34,
    )

    # Accordion flexible neck (matte rose silicone)
    m_neck_silicone = make_pbr_mat(
        "wand_neck_silicone",
        0xE07392,
        metallic=0.0,
        roughness=0.62,
    )
    m_neck_valley = make_pbr_mat(
        "wand_neck_valley_deep",
        0xBA4E6E,
        metallic=0.0,
        roughness=0.68,
    )

    # Flared inner bell + large matte sakura silicone dome head
    m_head_collar = make_pbr_mat(
        "wand_collar_blush",
        0xF8C5D3,
        metallic=0.0,
        roughness=0.30,
        coat_weight=0.22,
    )
    m_head_silicone = make_pbr_mat(
        "wand_head_silicone",
        0xF294AF,
        metallic=0.0,
        roughness=0.58,
    )
    m_head_groove = make_pbr_mat(
        "wand_head_groove_rose",
        0xD06A88,
        metallic=0.0,
        roughness=0.66,
    )

    # -------------------------------------------------------------------------
    # Build All 6 Named Hero Weapon Objects
    # -------------------------------------------------------------------------
    build_wand_handle(m_handle_body, m_handle_seam, m_handle_grip, m_dark_port)
    build_wand_lcd(m_lcd_bezel, m_lcd_inner_rim, m_lcd_screen)
    build_wand_power_btn(m_btn_recess, m_btn_chrome, m_btn_icon)
    build_wand_slider(m_slider_slot, m_slider_rim, m_slider_thumb)
    build_wand_neck(m_neck_silicone, m_neck_valley)
    build_wand_head(m_head_collar, m_head_silicone, m_head_groove)

    # Save clean weapon-only .blend first (no studio lights/camera cluttering source asset)
    bpy.ops.wm.save_as_mainfile(filepath=BLEND_OUT)
    print(f"Saved Blender source -> {BLEND_OUT}")

    # Export clean glTF 2.0 binary (.glb) with Y-up & embedded PBR materials/textures
    bpy.ops.export_scene.gltf(
        filepath=GLB_OUT,
        export_format="GLB",
        export_yup=True,
        export_apply=False,  # Preserve wandHead's exact pivot translation at neck top!
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_image_format="AUTO",
        export_cameras=False,
        export_lights=False,
    )
    inspect_exported_glb(GLB_OUT)

    # Render 800x800 studio beauty preview (lights & camera are not saved back to .blend/.glb)
    render_studio_preview(PREVIEW_OUT)


if __name__ == "__main__":
    main()
