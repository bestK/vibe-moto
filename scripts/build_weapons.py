"""
Blender 5.3+ Zelda: Breath of the Wild Hero-Asset Sculpting Pipeline for Vibe Moto Melee Weapons:
  - `public/models/weapon_fist.glb`   : Armored Brass/Titanium Knuckle Gauntlet with energy vents & wrist cuff (Weapon 0)
  - `public/models/weapon_bat.glb`    : Hyrule Knight / Street Slugger Bat with wood grain, riveted bands & Sheikah rune inlays (Weapon 1)
  - `public/models/weapon_chain.glb`  : Beveled Forged-Steel Interlocking Chain + Flanged Spiked Flail (Weapon 2)
  - `public/models/weapon_wrench.glb` : Heavy Stylized Mechanic's I-Beam Wrench with knurled nut & serrated chamfered jaws (Weapon 3)

Conventions (STRICTLY PRESERVED for HqAssets.ts / PlayerCharacterVisual.ts):
  - Local origin `(0, 0, 0)` is the EXACT palm grip center!
  - Weapon shaft extends cleanly along `+Z` (tip at `+Z`) with strike face along `-Y` / `+X`.
  - Material names encode `metal`/`steel`/`gold`/`chrome`/`glow`/`wood`/`leather`/`rubber`
    so `ZeldaToon` + `HqAssets.ts` apply crisp anime metallic specular glints & rune bloom.
  - Every weapon gets real C-accelerated BVH-raytraced hemisphere Ambient Occlusion +
    procedural wood grain / forged edge highlights baked cleanly into vertex `Col` (`COLOR_0`)!

Run:
  /opt/homebrew/bin/blender --background --python scripts/build_weapons.py
"""

import math
import os
import sys
import bpy
import bmesh
from mathutils import Euler, Matrix, Vector
from mathutils.bvhtree import BVHTree

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

from refine_bike_and_avatars import (
    SubsurfPart,
    clamp01,
    clear_scene,
    export_glb,
    hex_lin,
    hex_rgb_lin,
    mix_rgb,
    smoothstep,
)


def make_vcol_weapon_mat(
    name: str,
    hex_color: int,
    metallic: float = 0.0,
    roughness: float = 0.44,
    coat: float = 0.0,
    emission_hex: int | None = None,
    emission_strength: float = 0.0,
) -> bpy.types.Material:
    """
    Creates a weapon material that reads vertex `Col` (COLOR_0 = base_color * BVH_AO * procedural detail)
    while retaining exact metallic/roughness/coat/emission metadata & naming for Three.js ZeldaToon!
    """
    mat = bpy.data.materials.new(name=name)
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    rgba = hex_lin(hex_color)
    if bsdf:
        vcol = nt.nodes.new("ShaderNodeVertexColor")
        vcol.layer_name = "Col"
        nt.links.new(vcol.outputs["Color"], bsdf.inputs["Base Color"])
        bsdf.inputs["Metallic"].default_value = metallic
        bsdf.inputs["Roughness"].default_value = roughness
        if "Coat Weight" in bsdf.inputs:
            bsdf.inputs["Coat Weight"].default_value = coat
        if emission_hex is not None and emission_strength > 0.0:
            bsdf.inputs["Emission Color"].default_value = hex_lin(emission_hex)
            bsdf.inputs["Emission Strength"].default_value = emission_strength
    mat.diffuse_color = rgba
    # Store raw hex on custom property for BVH AO vertex baker
    mat["base_hex"] = hex_color
    mat["is_emissive"] = 1 if (emission_hex is not None and emission_strength > 0.0) else 0
    return mat


def _fibonacci_hemisphere_dirs(n: int) -> list[Vector]:
    """Deterministic low-discrepancy unit directions on the +Z hemisphere."""
    dirs: list[Vector] = []
    golden = math.pi * (3.0 - math.sqrt(5.0))
    for i in range(n):
        z = (i + 0.5) / n  # 0..1 cosine-biased upward
        z = 0.12 + 0.88 * z
        r = math.sqrt(max(0.0, 1.0 - z * z))
        theta = golden * i
        dirs.append(Vector((math.cos(theta) * r, math.sin(theta) * r, z)).normalized())
    return dirs


_HEMI_DIRS = _fibonacci_hemisphere_dirs(36)


def bake_weapon_bvh_ao(
    obj: bpy.types.Object,
    ray_dist: float = 0.18,
    ao_min: float = 0.50,
    custom_paint_fn=None,
):
    """
    Bakes crisp BVH-raytraced hemisphere Ambient Occlusion + subtle forged/wood procedural
    shading into vertex color attribute `Col` (`COLOR_0`) so Zelda cel shading has deep,
    sculpted Nintendo hero-asset crevices!
    """
    mesh: bpy.types.Mesh = obj.data
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bm.verts.ensure_lookup_table()
    bm.faces.ensure_lookup_table()
    bvh = BVHTree.FromBMesh(bm)

    # Precompute base linear RGB per material slot
    mat_rgbs: list[tuple[float, float, float]] = []
    mat_emissive: list[bool] = []
    mat_names: list[str] = []
    for m in mesh.materials:
        hx = int(m.get("base_hex", 0xFFFFFF))
        mat_rgbs.append(hex_rgb_lin(hx))
        mat_emissive.append(bool(m.get("is_emissive", 0)))
        mat_names.append(m.name)

    # Compute per-vertex BVH hemisphere AO once (fast in C!)
    vert_ao: list[float] = [1.0] * len(mesh.vertices)
    eps = 0.0014
    for vi, v in enumerate(mesh.vertices):
        p = v.co
        n = v.normal
        if n.length_squared < 1e-8:
            n = Vector((0.0, 0.0, 1.0))
        else:
            n = n.normalized()
        ref = Vector((1.0, 0.0, 0.0)) if abs(n.x) < 0.85 else Vector((0.0, 1.0, 0.0))
        t_u = n.cross(ref).normalized()
        t_v = n.cross(t_u).normalized()
        origin = p + n * eps

        occ = 0.0
        for d in _HEMI_DIRS:
            wdir = t_u * d.x + t_v * d.y + n * d.z
            hit_loc, _hit_n, _hit_idx, hit_d = bvh.ray_cast(origin, wdir, ray_dist)
            if hit_loc is not None and hit_d is not None:
                # Smooth distance falloff so tight crevices shade deeper than distant neighbors
                occ += (1.0 - hit_d / ray_dist) ** 1.35

        ao = 1.0 - (occ / len(_HEMI_DIRS)) * 1.15
        ao = ao_min + (1.0 - ao_min) * clamp01(ao)
        vert_ao[vi] = ao

    bm.free()

    # Write per-loop colors (preserves crisp multi-material boundaries with zero bleeding!)
    if "Col" in mesh.color_attributes:
        mesh.color_attributes.remove(mesh.color_attributes["Col"])
    vcol = mesh.color_attributes.new(name="Col", type="BYTE_COLOR", domain="CORNER")

    for poly in mesh.polygons:
        mi = poly.material_index
        base_rgb = mat_rgbs[mi] if mi < len(mat_rgbs) else (1.0, 1.0, 1.0)
        is_em = mat_emissive[mi] if mi < len(mat_emissive) else False
        mname = mat_names[mi] if mi < len(mat_names) else ""
        for li in poly.loop_indices:
            vi = mesh.loops[li].vertex_index
            v = mesh.vertices[vi]
            if is_em:
                # Keep glowing runes/accents pure luminous color!
                cr, cg, cb = base_rgb
            else:
                rgb = base_rgb
                if custom_paint_fn is not None:
                    rgb = custom_paint_fn(v.co, v.normal, mname, rgb)
                ao = vert_ao[vi]
                # Subtle warm studio top-lift so hero metals/woods feel vibrant under BOTW sky
                lift = 0.96 + 0.06 * clamp01(v.normal.z * 0.5 + 0.5)
                f = ao * lift
                cr = clamp01(rgb[0] * f)
                cg = clamp01(rgb[1] * f)
                cb = clamp01(rgb[2] * f)
            vcol.data[li].color = (cr, cg, cb, 1.0)

    mesh.update()


def add_torus_to_part(
    part: SubsurfPart,
    loc: tuple[float, float, float],
    major_rx: float,
    major_rz: float,
    minor_r: float,
    mat: bpy.types.Material,
    rot: tuple[float, float, float] = (0.0, 0.0, 0.0),
    maj_s: int = 24,
    min_s: int = 12,
    edge_split_deg: float | None = None,
):
    """Builds a smooth oval/circular forged ring or knuckle loop."""
    bm = bmesh.new()
    rings = []
    for i in range(maj_s):
        th = (2.0 * math.pi * i) / maj_s
        ct, st = math.cos(th), math.sin(th)
        cx, cz = major_rx * ct, major_rz * st
        nx, nz = ct / max(1e-5, major_rx), st / max(1e-5, major_rz)
        nl = math.hypot(nx, nz)
        nx, nz = nx / nl, nz / nl
        ring = []
        for j in range(min_s):
            ph = (2.0 * math.pi * j) / min_s
            cp, sp = math.cos(ph), math.sin(ph)
            p = Vector((cx + nx * minor_r * cp, minor_r * sp, cz + nz * minor_r * cp))
            ring.append(bm.verts.new(p))
        rings.append(ring)
    for i in range(maj_s):
        r0, r1 = rings[i], rings[(i + 1) % maj_s]
        for j in range(min_s):
            j2 = (j + 1) % min_s
            bm.faces.new((r0[j], r1[j], r1[j2], r0[j2]))
    m = Matrix.Translation(loc) @ Euler(rot, "XYZ").to_matrix().to_4x4()
    bmesh.ops.transform(bm, matrix=m, verts=bm.verts)
    part._finalize_sub(bm, mat, subsurf=0, smooth=True, edge_split_deg=edge_split_deg)


def add_beveled_chain_link(
    part: SubsurfPart,
    loc: tuple[float, float, float],
    major_rx: float,
    major_rz: float,
    bar_half_w: float,
    bar_half_t: float,
    mat: bpy.types.Material,
    rot: tuple[float, float, float] = (0.0, 0.0, 0.0),
    maj_s: int = 24,
):
    """
    Sculpts a crisp forged-steel chain link with an 8-point chamfered rectangular bar cross-section
    (flat hammered inner/outer faces + 45° specular bevels) so ZeldaToon catches sharp anime metal glints!
    """
    # Chamfered octagonal forged-bar cross section (radial_off, lateral_off)
    c = 0.56
    prof = [
        ( bar_half_w,       bar_half_t * c),
        ( bar_half_w * c,   bar_half_t),
        (-bar_half_w * c,   bar_half_t),
        (-bar_half_w,       bar_half_t * c),
        (-bar_half_w,      -bar_half_t * c),
        (-bar_half_w * c,  -bar_half_t),
        ( bar_half_w * c,  -bar_half_t),
        ( bar_half_w,      -bar_half_t * c),
    ]
    n_p = len(prof)
    bm = bmesh.new()
    rings = []
    for i in range(maj_s):
        th = (2.0 * math.pi * i) / maj_s
        ct, st = math.cos(th), math.sin(th)
        # Squircle-stadium oval centerline for authentic forged heavy anchor chain!
        cx = major_rx * math.copysign(abs(ct) ** 0.82, ct)
        cz = major_rz * math.copysign(abs(st) ** 0.88, st)
        nx, nz = ct / max(1e-5, major_rx), st / max(1e-5, major_rz)
        nl = math.hypot(nx, nz)
        nx, nz = nx / nl, nz / nl
        ring = []
        for r_off, y_off in prof:
            p = Vector((cx + nx * r_off, y_off, cz + nz * r_off))
            ring.append(bm.verts.new(p))
        rings.append(ring)
    for i in range(maj_s):
        r0, r1 = rings[i], rings[(i + 1) % maj_s]
        for j in range(n_p):
            j2 = (j + 1) % n_p
            bm.faces.new((r0[j], r1[j], r1[j2], r0[j2]))
    m = Matrix.Translation(loc) @ Euler(rot, "XYZ").to_matrix().to_4x4()
    bmesh.ops.transform(bm, matrix=m, verts=bm.verts)
    part._finalize_sub(bm, mat, subsurf=0, smooth=True, edge_split_deg=38.0)


def add_lathe_z(
    part: SubsurfPart,
    profile_rz: list[tuple[float, float]],
    mat: bpy.types.Material,
    segs: int = 36,
    edge_split_deg: float | None = None,
):
    """Revolves (radius, z) profile around +Z axis to sculpt true turned bats, pommels & collars."""
    bm = bmesh.new()
    rings = []
    for rad, z in profile_rz:
        ring = []
        for k in range(segs):
            a = (2.0 * math.pi * k) / segs
            ring.append(bm.verts.new((rad * math.cos(a), rad * math.sin(a), z)))
        rings.append(ring)
    for i in range(len(rings) - 1):
        r0, r1 = rings[i], rings[i + 1]
        for k in range(segs):
            k2 = (k + 1) % segs
            bm.faces.new((r0[k], r0[k2], r1[k2], r1[k]))
    vb = bm.verts.new((0.0, 0.0, profile_rz[0][1] - 0.003))
    vt = bm.verts.new((0.0, 0.0, profile_rz[-1][1] + 0.003))
    for k in range(segs):
        k2 = (k + 1) % segs
        bm.faces.new((rings[0][k2], rings[0][k], vb))
        bm.faces.new((rings[-1][k], rings[-1][k2], vt))
    part._finalize_sub(bm, mat, subsurf=0, smooth=True, edge_split_deg=edge_split_deg)


def add_faceted_spike(
    part: SubsurfPart,
    base: Vector,
    tip: Vector,
    r_base: float,
    mat_spike: bpy.types.Material,
    mat_collar: bpy.types.Material | None = None,
    sides: int = 6,
):
    """Builds a crisp faceted forged weapon spike with optional beveled hexagonal seating collar."""
    d = tip - base
    length = d.length
    if length < 1e-5:
        return
    u_dir = d / length
    p_mid = base.lerp(tip, 0.24)
    if mat_collar is not None:
        c0 = base - u_dir * 0.003
        c1 = base + u_dir * 0.011
        part.tube([tuple(c0), tuple(c1)], [r_base * 1.24, r_base * 1.10], mat_collar, segs=sides, edge_split_deg=35.0)
    part.tube(
        [tuple(base), tuple(p_mid), tuple(tip)],
        [r_base, r_base * 0.78, max(0.0018, r_base * 0.14)],
        mat_spike,
        segs=sides,
        edge_split_deg=35.0,
    )


# -----------------------------------------------------------------------------
# WEAPON 0: ARMORED BRASS/TITANIUM KNUCKLE GAUNTLET (`weapon_fist.glb`)
# Fits right across the sculpted knuckles with beveled finger armor plates,
# wrist cuff strap, glowing Sheikah-amber energy accents & faceted tungsten spikes!
# -----------------------------------------------------------------------------
def build_weapon_fist():
    clear_scene()
    col = bpy.context.scene.collection

    m_brass = make_vcol_weapon_mat("wp_gold_brass", 0xF4BD36, metallic=0.90, roughness=0.20, coat=0.45)
    m_titanium = make_vcol_weapon_mat("wp_metal_titanium", 0xC6D3E4, metallic=0.92, roughness=0.18, coat=0.35)
    m_dark = make_vcol_weapon_mat("wp_metal_dark", 0x262D3B, metallic=0.72, roughness=0.34)
    m_wrap = make_vcol_weapon_mat("wp_leather_crimson", 0xD8263E, roughness=0.68)
    m_cuff = make_vcol_weapon_mat("wp_leather_cuff", 0x241B19, roughness=0.74)
    m_glow_cyan = make_vcol_weapon_mat(
        "wp_glow_rune", 0x3CF4E8, roughness=0.12, emission_hex=0x28E8DC, emission_strength=2.6
    )
    m_glow_amber = make_vcol_weapon_mat(
        "wp_glow_amber", 0xFFBC2A, roughness=0.14, emission_hex=0xFFA818, emission_strength=2.4
    )

    p = SubsurfPart("Weapon_Fist", pivot=(0.0, 0.0, 0.0))

    # 1. Ergonomic sculpted palm bolster + compact armored wrist-cuff strap hugging back of hand!
    p.box((0.0, 0.0, -0.024), (0.148, 0.044, 0.036), m_dark, bevel=0.013, subsurf=1)
    # Crimson fighter leather wrap strips diagonally crossing the palm bolster
    for xo in (-0.046, 0.0, 0.046):
        p.box((xo, 0.0, -0.024), (0.026, 0.049, 0.040), m_wrap, rot=(0.0, 0.16, 0.0), bevel=0.007, subsurf=1)
    # Compact armored wrist-cuff arch on back-of-hand side (-Z, offset slightly in -Y so it frames the wrist cleanly)
    p.box((0.0, -0.008, -0.052), (0.132, 0.046, 0.024), m_cuff, bevel=0.009, subsurf=1)
    p.box((0.0, -0.028, -0.052), (0.118, 0.014, 0.020), m_titanium, bevel=0.004, edge_split_deg=40.0)
    # Brass cuff buckle clasp & twin gold rivets on wrist strap
    p.box((0.0, -0.035, -0.052), (0.036, 0.012, 0.026), m_brass, bevel=0.004, edge_split_deg=38.0)
    for sx in (-0.046, 0.046):
        p.cyl((sx, -0.034, -0.052), 0.0065, 0.0065, 0.008, m_brass, axis="Y", segs=10)

    # 2. 4 Forged Beveled Brass Finger Rings + Overlapping Beveled Armored Knuckle Plates!
    ring_xs = (-0.054, -0.018, 0.018, 0.054)
    for idx, rx in enumerate(ring_xs):
        add_torus_to_part(
            p, (rx, 0.0, 0.025), 0.0215, 0.0245, 0.0082, m_brass,
            rot=(math.pi * 0.5, 0.0, 0.0), maj_s=24, min_s=10
        )
        # Beveled titanium armored finger plate crest shielding each knuckle (slight arch height for middle fingers!)
        arch_z = 0.004 if idx in (1, 2) else 0.0
        p.box(
            (rx, -0.016, 0.046 + arch_z), (0.032, 0.022, 0.026), m_titanium,
            rot=(0.18, 0.0, 0.0), bevel=0.006, bevel_segs=2, edge_split_deg=42.0
        )
        # Recessed glowing turquoise energy gem inlaid into each knuckle armor plate!
        p.box(
            (rx, -0.027, 0.047 + arch_z), (0.012, 0.006, 0.012), m_glow_cyan,
            rot=(0.18, math.pi * 0.25, 0.0), bevel=0.002
        )

    # 3. Heavy Stepped Forged Brass + Titanium Strike Bridge across all 4 knuckles!
    p.box((0.0, 0.0, 0.062), (0.172, 0.044, 0.032), m_brass, bevel=0.010, bevel_segs=2, edge_split_deg=42.0)
    p.box((0.0, 0.0, 0.064), (0.156, 0.048, 0.016), m_dark, bevel=0.004, edge_split_deg=40.0)
    # Luminous kinetic amber energy channel embedded cleanly inside the dark strike channel!
    p.box((0.0, 0.0, 0.064), (0.146, 0.051, 0.0085), m_glow_amber, bevel=0.0025)

    # 4. 4 Faceted Hexagonal Tungsten Strike Spikes seated in beveled dark-titanium collars!
    for idx, rx in enumerate(ring_xs):
        tip_ext = 0.054 if idx in (1, 2) else 0.046
        add_faceted_spike(
            p,
            Vector((rx, 0.0, 0.076)),
            Vector((rx, 0.0, 0.076 + tip_ext)),
            r_base=0.0145,
            mat_spike=m_titanium,
            mat_collar=m_dark,
            sides=6,
        )

    # 5. Sculpted Armored Side Thumb-Guard & Pinky-Guard Horns with brass rivets!
    for sx in (-1.0, 1.0):
        p.tube(
            [
                (sx * 0.070, -0.004, -0.048),
                (sx * 0.092, 0.0, -0.012),
                (sx * 0.098, 0.0, 0.024),
                (sx * 0.085, 0.0, 0.062),
            ],
            [0.011, 0.014, 0.0145, 0.0125],
            m_brass,
            segs=10,
            edge_split_deg=42.0,
        )
        p.cyl((sx * 0.097, 0.0, 0.018), 0.0085, 0.0085, 0.028, m_titanium, axis="Y", segs=8)

    obj = p.finish(col)

    def paint_fist(co: Vector, n: Vector, mname: str, rgb: tuple[float, float, float]):
        # Subtle forged sheen variation on brass & titanium plates
        if "gold" in mname or "metal" in mname:
            edge_hi = 0.94 + 0.12 * clamp01(abs(n.z) * 0.7 + abs(n.y) * 0.3)
            return (clamp01(rgb[0] * edge_hi), clamp01(rgb[1] * edge_hi), clamp01(rgb[2] * edge_hi))
        return rgb

    bake_weapon_bvh_ao(obj, ray_dist=0.14, ao_min=0.52, custom_paint_fn=paint_fist)
    return export_glb("weapon_fist.glb", export_skins=False)


# -----------------------------------------------------------------------------
# WEAPON 1: HYRULE KNIGHT / STREET SLUGGER BAT (`weapon_bat.glb`)
# Origin (0,0,0) = center of leather grip handle; barrel + Sheikah rune inlays +
# riveted beveled steel bands + faceted spikes along +Z (-0.17..+0.97m)!
# -----------------------------------------------------------------------------
def build_weapon_bat():
    clear_scene()
    col = bpy.context.scene.collection

    m_wood = make_vcol_weapon_mat("bat_wood_hickory", 0xD89146, roughness=0.46, coat=0.28)
    m_grip = make_vcol_weapon_mat("bat_leather_grip", 0x1B1F29, roughness=0.78)
    m_tape = make_vcol_weapon_mat("bat_leather_tape", 0xDE283E, roughness=0.62)
    m_steel = make_vcol_weapon_mat("bat_metal_steel", 0x364052, metallic=0.86, roughness=0.28)
    m_spike = make_vcol_weapon_mat("bat_metal_chrome", 0xDEE7F4, metallic=0.95, roughness=0.15)
    m_gold = make_vcol_weapon_mat("bat_gold_brass", 0xF4BA30, metallic=0.88, roughness=0.22, coat=0.35)
    m_rune = make_vcol_weapon_mat(
        "bat_glow_rune", 0x3CF4E8, roughness=0.12, emission_hex=0x28E8DC, emission_strength=2.5
    )

    p = SubsurfPart("Weapon_Bat", pivot=(0.0, 0.0, 0.0))

    # 1. Sculpted 36-segment turned hickory baseball bat profile (-0.165m .. +0.922m)
    bat_prof = [
        (0.025, -0.165),
        (0.037, -0.156),
        (0.036, -0.138),
        (0.021, -0.122),  # grip choke
        (0.022,  0.000),  # exact palm center (0,0,0)
        (0.024,  0.140),  # upper grip
        (0.031,  0.260),  # taper start
        (0.044,  0.420),  # mid barrel (rune zone)
        (0.056,  0.600),  # sweet-spot start
        (0.061,  0.760),  # peak barrel diameter (12.2cm crisp readability!)
        (0.059,  0.865),
        (0.047,  0.905),
        (0.022,  0.922),
    ]
    add_lathe_z(p, bat_prof, m_wood, segs=36)

    # 2. Ribbed dark leather grip sleeve + helical crimson grip tape + beveled brass ferrule & pommel!
    grip_prof = [
        (0.0238, -0.122),
        (0.0248,  0.000),
        (0.0262,  0.136),
        (0.0242,  0.146),
    ]
    add_lathe_z(p, grip_prof, m_grip, segs=28)

    tape_pts = []
    for i in range(48):
        t = i / 47.0
        z = -0.112 + t * 0.244
        r = 0.0244 + t * 0.0028
        a = t * 7.0 * 2.0 * math.pi
        tape_pts.append((math.cos(a) * r, math.sin(a) * r, z))
    p.tube(tape_pts, [0.0044] * len(tape_pts), m_tape, segs=8)

    # Machined beveled gold pommel cap + small forged steel lanyard ring at bottom
    pommel_prof = [
        (0.022, -0.175),
        (0.034, -0.168),
        (0.038, -0.156),
        (0.037, -0.146),
        (0.026, -0.140),
    ]
    add_lathe_z(p, pommel_prof, m_gold, segs=24, edge_split_deg=42.0)
    add_torus_to_part(p, (0.0, 0.0, -0.188), 0.014, 0.015, 0.0045, m_spike, maj_s=16, min_s=8)

    # Beveled brass grip-top ferrule collar with 6 micro-rivets
    ferrule_prof = [
        (0.0245, 0.136),
        (0.0285, 0.142),
        (0.0290, 0.162),
        (0.0260, 0.168),
    ]
    add_lathe_z(p, ferrule_prof, m_gold, segs=24, edge_split_deg=42.0)

    # 3. Subtle Glowing Sheikah Turquoise-Gold Rune Inlay Section along Taper (`z = 0.28..0.46`)!
    # Twin thin gold framing rings bounding the inlaid rune zone
    for zr, rr in ((0.275, 0.0332), (0.468, 0.0485)):
        ring_prof = [
            (rr - 0.002, zr - 0.010),
            (rr + 0.0035, zr - 0.007),
            (rr + 0.0035, zr + 0.007),
            (rr - 0.002, zr + 0.010),
        ]
        add_lathe_z(p, ring_prof, m_gold, segs=28, edge_split_deg=42.0)

    # 4 recessed dark-steel rune channels with glowing Sheikah turquoise diamond & bar inlays!
    for k in range(4):
        ang = (2.0 * math.pi * k) / 4.0 + math.pi * 0.25
        ca, sa = math.cos(ang), math.sin(ang)
        # Tapered dark inlay housing hugging barrel slope
        p_lo = Vector((ca * 0.0345, sa * 0.0345, 0.295))
        p_hi = Vector((ca * 0.0470, sa * 0.0470, 0.448))
        p_mid = p_lo.lerp(p_hi, 0.5)
        slope = math.atan2(0.0470 - 0.0345, 0.448 - 0.295)
        # Rotate box to lie flush on barrel at angle `ang` and match taper slope
        rot_z = ang
        m_rune_orient = Matrix.Translation(p_mid) @ Matrix.Rotation(rot_z, 4, "Z") @ Matrix.Rotation(-slope, 4, "Y")
        # Build dark inlay bezel + glowing cyan center bar + twin glowing diamond sigils
        bm_r = bmesh.new()
        bmesh.ops.create_cube(bm_r, size=1.0)
        for v in bm_r.verts:
            v.co.x *= 0.008
            v.co.y *= 0.018
            v.co.z *= 0.145
        bmesh.ops.bevel(bm_r, geom=list(bm_r.edges), offset=0.002, segments=1, affect="EDGES", clamp_overlap=True)
        bmesh.ops.transform(bm_r, matrix=m_rune_orient, verts=bm_r.verts)
        p._finalize_sub(bm_r, m_steel, subsurf=0, smooth=True, edge_split_deg=40.0)

        # Glowing Sheikah rune trace + 3 luminous diamond nodes proud by 2mm
        for dz, sz_y, sz_z in ((-0.042, 0.011, 0.018), (0.0, 0.013, 0.032), (0.042, 0.011, 0.018)):
            bm_g = bmesh.new()
            bmesh.ops.create_cube(bm_g, size=1.0)
            for v in bm_g.verts:
                v.co.x *= 0.006
                v.co.y *= sz_y
                v.co.z *= sz_z
            m_g = m_rune_orient @ Matrix.Translation((0.0035, 0.0, dz))
            bmesh.ops.transform(bm_g, matrix=m_g, verts=bm_g.verts)
            p._finalize_sub(bm_g, m_rune, subsurf=0, smooth=False)

    # 4. Twin Heavy Beveled Forged-Steel Reinforcement Bands + Brass Rivets + Faceted Spikes!
    for zb, rb in ((0.56, 0.0565), (0.76, 0.0620)):
        band_prof = [
            (rb - 0.003, zb - 0.034),
            (rb + 0.0035, zb - 0.029),
            (rb + 0.0045, zb - 0.018),
            (rb + 0.0045, zb + 0.018),
            (rb + 0.0035, zb + 0.029),
            (rb - 0.003, zb + 0.034),
        ]
        add_lathe_z(p, band_prof, m_steel, segs=32, edge_split_deg=40.0)

        # 5 Forged Faceted Steel Slugger Spikes + 5 Gold Brass Rivets alternating around each band!
        n_sp = 5
        ang_off = 0.0 if zb < 0.65 else math.pi / n_sp
        for k in range(n_sp):
            a = (2.0 * math.pi * k) / n_sp + ang_off
            ca, sa = math.cos(a), math.sin(a)
            p_base = Vector((ca * (rb + 0.001), sa * (rb + 0.001), zb))
            p_tip = Vector((ca * (rb + 0.072), sa * (rb + 0.072), zb + 0.008))
            add_faceted_spike(p, p_base, p_tip, r_base=0.0145, mat_spike=m_spike, mat_collar=m_gold, sides=6)

            # Twin brass dome rivets tucked between spikes (upper & lower band rim)
            ar = a + math.pi / n_sp
            cr, sr = math.cos(ar), math.sin(ar)
            for rdz in (-0.016, 0.016):
                r_pos = Vector((cr * (rb + 0.0055), sr * (rb + 0.0055), zb + rdz))
                p.tube(
                    [tuple(r_pos - Vector((cr, sr, 0)) * 0.003), tuple(r_pos + Vector((cr, sr, 0)) * 0.004)],
                    [0.0055, 0.0032], m_gold, segs=8
                )

    # 5. Heavy Beveled Domed Steel End-Cap + Gold Crown Collar + Faceted Tip Spike!
    cap_prof = [
        (0.056, 0.880),
        (0.054, 0.896),
        (0.044, 0.914),
        (0.026, 0.924),
    ]
    add_lathe_z(p, cap_prof, m_steel, segs=28, edge_split_deg=42.0)
    add_faceted_spike(
        p, Vector((0.0, 0.0, 0.920)), Vector((0.0, 0.0, 0.978)),
        r_base=0.015, mat_spike=m_spike, mat_collar=m_gold, sides=6
    )

    obj = p.finish(col)

    c_wood_hi = hex_rgb_lin(0xE8A85B)
    c_wood_mid = hex_rgb_lin(0xD2843C)
    c_wood_dark = hex_rgb_lin(0x8D4A1E)

    def paint_bat(co: Vector, _n: Vector, mname: str, rgb: tuple[float, float, float]):
        if "wood" in mname:
            # Rich turned hickory wood-grain fibers + subtle toasted golden-brown barrel gradient!
            ang = math.atan2(co.y, co.x)
            grain_a = 0.5 + 0.5 * math.sin(ang * 9.0 + co.z * 7.5 + math.sin(co.z * 16.0) * 0.65)
            grain_b = 0.5 + 0.5 * math.sin(ang * 17.0 - co.z * 5.0)
            g_t = smoothstep(0.32, 0.82, grain_a * 0.68 + grain_b * 0.32)
            # Warm lighter honey handle -> richer toasted hickory barrel
            z_t = smoothstep(0.18, 0.86, co.z)
            base_w = mix_rgb(c_wood_hi, c_wood_mid, z_t)
            return mix_rgb(base_w, c_wood_dark, g_t * 0.42)
        return rgb

    bake_weapon_bvh_ao(obj, ray_dist=0.16, ao_min=0.48, custom_paint_fn=paint_bat)
    return export_glb("weapon_bat.glb", export_skins=False)


# -----------------------------------------------------------------------------
# WEAPON 2: BEVELED FORGED-STEEL CHAIN & FLANGED SPIKED FLAIL (`weapon_chain.glb`)
# Origin (0,0,0) = leather-wrapped whip handle; 10 chamfered forged steel links ->
# flanged Hyrule morning-star wrecking head!
# -----------------------------------------------------------------------------
def build_weapon_chain():
    clear_scene()
    col = bpy.context.scene.collection

    m_steel = make_vcol_weapon_mat("chain_metal_steel", 0xC6D4E6, metallic=0.94, roughness=0.18, coat=0.30)
    m_iron = make_vcol_weapon_mat("chain_metal_iron", 0x333C4E, metallic=0.86, roughness=0.28)
    m_gold = make_vcol_weapon_mat("chain_gold_brass", 0xF2B830, metallic=0.88, roughness=0.22)
    m_grip = make_vcol_weapon_mat("chain_leather_grip", 0x1D1F28, roughness=0.78)
    m_wrap = make_vcol_weapon_mat("chain_leather_red", 0xDC263C, roughness=0.60)
    m_glow = make_vcol_weapon_mat(
        "chain_glow_ember", 0xFF5A2A, roughness=0.16, emission_hex=0xFF3E1E, emission_strength=2.3
    )

    p = SubsurfPart("Weapon_Chain", pivot=(0.0, 0.0, 0.0))

    # 1. Contoured leather-wrapped biker/knight whip handle + flared steel pommel + cross-flanged hand guard!
    handle_prof = [
        (0.025, -0.105),
        (0.027, -0.055),
        (0.029,  0.000),
        (0.028,  0.055),
        (0.026,  0.095),
    ]
    add_lathe_z(p, handle_prof, m_grip, segs=26)

    # Helical crimson leather wrap strap around handle
    wrap_pts = []
    for i in range(40):
        t = i / 39.0
        z = -0.088 + t * 0.176
        r = 0.0282 + math.sin(t * math.pi) * 0.0022
        a = t * 5.5 * 2.0 * math.pi
        wrap_pts.append((math.cos(a) * r, math.sin(a) * r, z))
    p.tube(wrap_pts, [0.0046] * len(wrap_pts), m_wrap, segs=8)

    # Beveled forged-iron pommel with brass butt-stud
    pom_prof = [
        (0.022, -0.144),
        (0.036, -0.134),
        (0.039, -0.118),
        (0.034, -0.102),
    ]
    add_lathe_z(p, pom_prof, m_iron, segs=22, edge_split_deg=42.0)
    p.cyl((0.0, 0.0, -0.148), 0.018, 0.012, 0.012, m_gold, axis="Z", segs=14)

    # Flared forged-steel hand-guard collar + brass ring + heavy D-shackle & swivel pin!
    guard_prof = [
        (0.028, 0.092),
        (0.044, 0.104),
        (0.045, 0.118),
        (0.034, 0.128),
    ]
    add_lathe_z(p, guard_prof, m_iron, segs=24, edge_split_deg=40.0)
    p.cyl((0.0, 0.0, 0.108), 0.0465, 0.0465, 0.009, m_gold, axis="Z", segs=24, edge_split_deg=42.0)
    add_beveled_chain_link(
        p, (0.0, 0.0, 0.152), major_rx=0.028, major_rz=0.038,
        bar_half_w=0.010, bar_half_t=0.009, mat=m_steel, rot=(0.0, 0.0, 0.0), maj_s=22
    )
    p.cyl((0.0, 0.0, 0.126), 0.009, 0.009, 0.064, m_gold, axis="X", segs=12)

    # 2. 10 TRUE INTERLOCKING BEVELED FORGED-STEEL CHAIN LINKS in a lively whip S-curve!
    n_links = 10
    cur_pos = Vector((0.0, 0.0, 0.218))
    step_z = 0.078
    for i in range(n_links):
        t = i / (n_links - 1)
        y_off = -math.sin(t * math.pi * 0.85) * 0.095
        x_off = math.sin(t * math.pi * 1.4) * 0.022
        l_pos = Vector((x_off, y_off, cur_pos.z + i * step_z))
        rot_z = 0.0 if (i % 2 == 0) else math.pi * 0.5
        pitch_x = -0.18 * math.cos(t * math.pi * 0.85)
        link_mat = m_steel if (i % 2 == 0) else m_iron
        add_beveled_chain_link(
            p,
            tuple(l_pos),
            major_rx=0.026,
            major_rz=0.048,
            bar_half_w=0.0125,
            bar_half_t=0.0105,
            mat=link_mat,
            rot=(pitch_x, 0.0, rot_z),
            maj_s=22,
        )
        # Subtle forged weld collar stud on each link side
        stud_rot = (pitch_x, 0.0, rot_z)
        m_l = Matrix.Translation(l_pos) @ Euler(stud_rot, "XYZ").to_matrix().to_4x4()
        p.box(tuple(m_l @ Vector((0.026, 0.0, 0.0))), (0.014, 0.024, 0.016), m_gold if (i % 3 == 0) else m_steel, rot=stud_rot, bevel=0.003)

    # 3. WEIGHTED FLANGED & SPIKED HYRULE MORNING-STAR FLAIL HEAD (`z ≈ 1.05m`)!
    head_c = Vector((0.015, -0.045, cur_pos.z + n_links * step_z + 0.055))

    # Main forged iron core sphere
    bm_s = bmesh.new()
    bmesh.ops.create_uvsphere(bm_s, u_segments=24, v_segments=16, radius=0.088)
    bmesh.ops.transform(bm_s, matrix=Matrix.Translation(head_c), verts=bm_s.verts)
    p._finalize_sub(bm_s, m_iron, subsurf=0, smooth=True)

    # 4 Beveled forged-steel meridian flange ribs wrapping the flail ball (gives killer medieval-Zelda silhouette!)
    for k in range(4):
        ang = (math.pi * k) / 4.0
        add_beveled_chain_link(
            p, tuple(head_c), major_rx=0.089, major_rz=0.089,
            bar_half_w=0.010, bar_half_t=0.011, mat=m_steel,
            rot=(0.0, 0.0, ang), maj_s=24
        )

    # Equatorial glowing ember energy collar framed by twin beveled brass retaining rings!
    p.cyl(tuple(head_c), 0.095, 0.095, 0.022, m_glow, axis="Z", segs=24)
    for dz in (-0.015, 0.015):
        p.cyl(tuple(head_c + Vector((0.0, 0.0, dz))), 0.096, 0.096, 0.008, m_gold, axis="Z", segs=24, edge_split_deg=42.0)

    # Heavy beveled swivel crown collar joining chain to flail ball
    crown_prof = [
        (0.032, head_c.z - 0.110),
        (0.044, head_c.z - 0.098),
        (0.052, head_c.z - 0.072),
    ]
    bm_cr = bmesh.new()
    rings = []
    segs = 20
    for rad, zz in crown_prof:
        ring = []
        for k in range(segs):
            a = (2.0 * math.pi * k) / segs
            ring.append(bm_cr.verts.new((head_c.x + rad * math.cos(a), head_c.y + rad * math.sin(a), zz)))
        rings.append(ring)
    for i in range(len(rings) - 1):
        r0, r1 = rings[i], rings[i + 1]
        for k in range(segs):
            k2 = (k + 1) % segs
            bm_cr.faces.new((r0[k], r0[k2], r1[k2], r1[k]))
    bm_cr.faces.new(list(reversed(rings[0])))
    bm_cr.faces.new(rings[-1])
    p._finalize_sub(bm_cr, m_steel, subsurf=0, smooth=True, edge_split_deg=40.0)

    # 9 Sharp 6-Sided Faceted Forged-Steel Flail Spikes with brass hexagonal washers!
    spike_dirs = [
        Vector((0, 0, 1)),
        Vector((1, 0, 0)), Vector((-1, 0, 0)), Vector((0, 1, 0)), Vector((0, -1, 0)),
        Vector((0.7, 0.7, 0.65)).normalized(),
        Vector((-0.7, 0.7, 0.65)).normalized(),
        Vector((0.7, -0.7, 0.65)).normalized(),
        Vector((-0.7, -0.7, 0.65)).normalized(),
    ]
    for sd in spike_dirs:
        p0 = head_c + sd * 0.080
        p1 = head_c + sd * 0.172
        add_faceted_spike(p, p0, p1, r_base=0.019, mat_spike=m_steel, mat_collar=m_gold, sides=6)

    obj = p.finish(col)
    bake_weapon_bvh_ao(obj, ray_dist=0.16, ao_min=0.46)
    return export_glb("weapon_chain.glb", export_skins=False)


# -----------------------------------------------------------------------------
# WEAPON 3: HEAVY STYLIZED MECHANIC'S WRENCH (`weapon_wrench.glb`)
# Origin (0,0,0) = knurled grip center; true recessed I-beam handle, knurled
# steel worm-gear adjusting nut & chamfered serrated jaws!
# -----------------------------------------------------------------------------
def build_weapon_wrench():
    clear_scene()
    col = bpy.context.scene.collection

    m_red = make_vcol_weapon_mat("wr_lacquer_red", 0xDF2834, metallic=0.32, roughness=0.32, coat=0.55)
    m_steel = make_vcol_weapon_mat("wr_metal_steel", 0xD2DCEB, metallic=0.94, roughness=0.17, coat=0.30)
    m_dark = make_vcol_weapon_mat("wr_metal_dark", 0x262D3B, metallic=0.76, roughness=0.32)
    m_gold = make_vcol_weapon_mat("wr_gold_brass", 0xF2B830, metallic=0.88, roughness=0.22)
    m_grip = make_vcol_weapon_mat("wr_rubber_grip", 0x171B24, roughness=0.82)
    m_glow = make_vcol_weapon_mat(
        "wr_glow_gauge", 0x3CF4E8, roughness=0.14, emission_hex=0x28E8DC, emission_strength=2.1
    )

    p = SubsurfPart("Weapon_Wrench", pivot=(0.0, 0.0, 0.0))

    # 1. Contoured Ergonomic Rubber Grip with Sleek Knurled Grip Bands + Beveled Chrome Ferrule & Lanyard Ring!
    p.box((0.0, 0.0, 0.01), (0.046, 0.058, 0.278), m_grip, bevel=0.014, subsurf=1)
    # 7 sleek flush-ribbed knurled grip bands wrapping the ergonomic handle
    for i in range(7):
        zg = -0.092 + i * 0.031
        p.box((0.0, 0.0, zg), (0.0475, 0.0595, 0.012), m_dark if (i % 2 == 0) else m_red, bevel=0.0035, edge_split_deg=42.0)
    # Beveled steel ferrule collar transitioning from grip into forged I-beam shaft
    p.box((0.0, 0.0, 0.158), (0.050, 0.066, 0.026), m_steel, bevel=0.006, edge_split_deg=40.0)
    # Chamfered red-forged lanyard pommel loop
    add_beveled_chain_link(
        p, (0.0, 0.0, -0.152), major_rx=0.025, major_rz=0.025,
        bar_half_w=0.0095, bar_half_t=0.0095, mat=m_red, maj_s=20
    )

    # 2. TRUE FORGED RECESSED I-BEAM HANDLE CHANNEL (`z = 0.17..0.68`)!
    # Thin central recessed web (gunmetal steel) flanked by thick beveled crimson outer I-beam flanges!
    p.box((0.0, 0.0, 0.425), (0.020, 0.062, 0.51), m_dark, bevel=0.003, edge_split_deg=40.0)
    for sy in (-1.0, 1.0):
        # Thick raised front & back I-beam rail flanges (creating a genuine recessed channel on both ±X sides!)
        p.box((0.0, sy * 0.029, 0.425), (0.044, 0.022, 0.52), m_red, bevel=0.006, bevel_segs=2, edge_split_deg=40.0)
    # End bridge caps closing the I-beam pocket cleanly + 4 forged recessed brass rivet studs!
    p.box((0.0, 0.0, 0.20), (0.042, 0.068, 0.055), m_red, bevel=0.007, edge_split_deg=40.0)
    p.box((0.0, 0.0, 0.65), (0.046, 0.078, 0.065), m_red, bevel=0.008, edge_split_deg=40.0)
    for rz in (0.28, 0.38, 0.48, 0.58):
        p.cyl((0.0, 0.0, rz), 0.0075, 0.0075, 0.028, m_gold, axis="X", segs=10)

    # 3. Detailed Jaw Collar Housing + Knurled Helical Steel Adjusting Worm Nut!
    # Upper & lower housing cheeks leaving a real window around the knurled worm nut at z=0.695!
    p.box((0.0, 0.026, 0.725), (0.062, 0.052, 0.135), m_red, bevel=0.011, edge_split_deg=42.0)
    p.box((0.0, -0.022, 0.652), (0.062, 0.088, 0.036), m_red, bevel=0.009, edge_split_deg=42.0)
    p.box((0.0, -0.022, 0.758), (0.062, 0.095, 0.044), m_red, bevel=0.010, edge_split_deg=42.0)
    # Brass pivot pin & subtle turquoise calibration accent bar on spine
    p.cyl((0.0, 0.026, 0.725), 0.012, 0.012, 0.068, m_gold, axis="X", segs=14)
    p.box((0.0, 0.053, 0.725), (0.016, 0.006, 0.072), m_glow, bevel=0.002)

    # Multi-rib knurled steel adjusting nut cleanly visible inside the collar window!
    p.cyl((0.0, -0.032, 0.705), 0.028, 0.028, 0.078, m_dark, axis="Z", segs=20)
    for k in range(6):
        zk = 0.674 + k * 0.0122
        p.cyl((0.0, -0.032, zk), 0.035, 0.035, 0.0075, m_steel, axis="Z", segs=18, edge_split_deg=38.0)

    # 4. Chamfered Fixed Lower Jaw + Heavy L-Shaped Sliding Upper Jaw with REAL Serrated Steel Teeth!
    # Fixed lower jaw body (chamfered heavy steel)
    p.box((0.0, -0.078, 0.778), (0.046, 0.125, 0.054), m_steel, bevel=0.009, bevel_segs=2, edge_split_deg=38.0)
    # 5 machined serrated grip teeth along top biting face of lower jaw
    for i in range(5):
        yt = -0.042 - i * 0.0185
        p.box((0.0, yt, 0.806), (0.040, 0.011, 0.012), m_dark, rot=(0.45, 0.0, 0.0), bevel=0.0015)

    # Sliding upper jaw threaded rack spine + chamfered L-hook head
    p.box((0.0, 0.022, 0.858), (0.042, 0.052, 0.195), m_steel, bevel=0.007, bevel_segs=2, edge_split_deg=38.0)
    # Threaded rack notches along back of slider spine
    for i in range(7):
        zr = 0.785 + i * 0.022
        p.box((0.0, 0.049, zr), (0.034, 0.008, 0.009), m_dark, bevel=0.0015)
    # Heavy chamfered upper movable hook jaw with angled nose bevel
    p.box(
        (0.0, -0.064, 0.922), (0.048, 0.162, 0.066), m_steel,
        bevel=0.012, bevel_segs=2, taper_y_neg=(0.82, 0.72), edge_split_deg=38.0
    )
    # 6 machined opposing serrated teeth along underside biting face of upper jaw
    for i in range(6):
        yt = -0.036 - i * 0.0185
        p.box((0.0, yt, 0.888), (0.040, 0.011, 0.012), m_dark, rot=(-0.45, 0.0, 0.0), bevel=0.0015)

    obj = p.finish(col)
    bake_weapon_bvh_ao(obj, ray_dist=0.16, ao_min=0.48)
    return export_glb("weapon_wrench.glb", export_skins=False)


def main():
    print("=== Building Zelda Hero-Crafted Melee Weapons (with BVH AO + Vertex Shading) ===")
    build_weapon_fist()
    build_weapon_bat()
    build_weapon_chain()
    build_weapon_wrench()
    print("=== ALL 4 HERO MELEE WEAPONS EXPORTED SUCCESSFULLY ===")


if __name__ == "__main__":
    main()
