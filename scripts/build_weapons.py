"""
Blender 5.3+ High-Poly Sculpting Pipeline for Vibe Moto Riding Combat Weapons:
  - `public/models/weapon_fist.glb`   : Forged Gold/Steel Spiked Power Knuckles / Biker Gauntlet (Weapon 0)
  - `public/models/weapon_bat.glb`    : Spiked Road-Rash Slugger Baseball Bat with wrapped grip tape (Weapon 1)
  - `public/models/weapon_chain.glb`  : Interlocking Forged Steel Chain + Spiked Wrecking Flail (Weapon 2)
  - `public/models/weapon_wrench.glb` : Bonus Heavy Red Cast-Iron Biker Pipe Wrench (Showcase Weapon 3)

Convention:
  - Local origin `(0, 0, 0)` is the EXACT palm grip center!
  - Weapon shaft extends cleanly along `+Z` (tip at `+Z`) with strike face along `-Y` / `+X`.
  - Uses Catmull-Clark SUBSURF + high-segment lathing + crisp EdgeSplit bevels for museum-grade detail!

Run:
  /Applications/Blender.app/Contents/MacOS/Blender --background --python scripts/build_weapons.py
"""

import math
import os
import sys
import bpy
import bmesh
from mathutils import Euler, Matrix, Vector

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

from refine_bike_and_avatars import (
    SubsurfPart,
    clear_scene,
    export_glb,
    make_mat,
)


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
):
    """Builds a smooth oval/circular forged steel chain link or knuckle ring."""
    bm = bmesh.new()
    rings = []
    for i in range(maj_s):
        th = (2.0 * math.pi * i) / maj_s
        ct, st = math.cos(th), math.sin(th)
        # Centerline of oval link in XZ plane
        cx, cz = major_rx * ct, major_rz * st
        # Outward radial unit vector in XZ plane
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
    part._finalize_sub(bm, mat, subsurf=0, smooth=True)


def add_lathe_z(
    part: SubsurfPart,
    profile_rz: list[tuple[float, float]],
    mat: bpy.types.Material,
    segs: int = 32,
    edge_split_deg: float | None = None,
):
    """Revolves (radius, z) profile around +Z axis to sculpt true turned baseball bats & grips!"""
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
    # Cap bottom & top poles
    vb = bm.verts.new((0.0, 0.0, profile_rz[0][1] - 0.004))
    vt = bm.verts.new((0.0, 0.0, profile_rz[-1][1] + 0.004))
    for k in range(segs):
        k2 = (k + 1) % segs
        bm.faces.new((rings[0][k2], rings[0][k], vb))
        bm.faces.new((rings[-1][k], rings[-1][k2], vt))
    part._finalize_sub(bm, mat, subsurf=0, smooth=True, edge_split_deg=edge_split_deg)


# -----------------------------------------------------------------------------
# WEAPON 0: SPIKED BRASS KNUCKLES / POWER BIKER GAUNTLET (`weapon_fist.glb`)
# Fits right across the sculpted knuckles with 4 forged brass rings, tungsten spikes & crimson wrap!
# -----------------------------------------------------------------------------
def build_weapon_fist():
    clear_scene()
    col = bpy.context.scene.collection

    m_brass = make_mat("wp_brass", 0xF2B830, metallic=0.88, roughness=0.22, coat=0.4)
    m_steel = make_mat("wp_steel", 0xCFD8E6, metallic=0.92, roughness=0.18)
    m_dark = make_mat("wp_dark", 0x1E222D, metallic=0.45, roughness=0.42)
    m_wrap = make_mat("wp_crimson", 0xD9233C, roughness=0.66)
    m_glow = make_mat("wp_amber_glow", 0xFFB824, roughness=0.16, emission_hex=0xFFA812, emission_strength=2.2)

    p = SubsurfPart("Weapon_Fist", pivot=(0.0, 0.0, 0.0))

    # Ergonomic palm bolster bar (sits squarely inside gripped palm at origin!)
    p.box((0.0, 0.0, -0.025), (0.145, 0.044, 0.036), m_dark, bevel=0.014, subsurf=1)
    # Crimson fighter wrist/palm tape wrap strips!
    for xo in (-0.045, 0.0, 0.045):
        p.box((xo, 0.0, -0.025), (0.028, 0.049, 0.041), m_wrap, rot=(0.0, 0.14, 0.0), bevel=0.008, subsurf=1)

    # 4 Forged Thick Brass Finger Rings aligned cleanly across knuckles!
    ring_xs = (-0.054, -0.018, 0.018, 0.054)
    for rx in ring_xs:
        add_torus_to_part(p, (rx, 0.0, 0.026), 0.022, 0.025, 0.0085, m_brass, rot=(math.pi * 0.5, 0.0, 0.0), maj_s=22, min_s=10)

    # Heavy beveled forged brass strike bridge across all 4 knuckles!
    p.box((0.0, 0.0, 0.060), (0.168, 0.044, 0.034), m_brass, bevel=0.011, subsurf=1)
    # Glowing kinetic energy accent channel embedded in bridge!
    p.box((0.0, 0.0, 0.060), (0.152, 0.047, 0.011), m_glow, bevel=0.004)

    # 4 Machined Conical Tungsten Strike Spikes jutting boldly out along +Z!
    for rx in ring_xs:
        p.cyl((rx, 0.0, 0.095), 0.015, 0.003, 0.048, m_steel, axis="Z", segs=18)
        p.cyl((rx, 0.0, 0.074), 0.018, 0.016, 0.012, m_dark, axis="Z", segs=16)

    # Side thumb-guard & pinky-guard curved steel horns
    for sx in (-1.0, 1.0):
        p.tube(
            [(sx * 0.072, 0.0, -0.025), (sx * 0.094, 0.0, 0.015), (sx * 0.082, 0.0, 0.058)],
            [0.013, 0.014, 0.013], m_brass, segs=12
        )

    p.finish(col)
    return export_glb("weapon_fist.glb", export_skins=False)


# -----------------------------------------------------------------------------
# WEAPON 1: SPIKED ROAD-RASH SLUGGER BASEBALL BAT (`weapon_bat.glb`)
# Origin (0,0,0) = center of leather grip handle; barrel + riveted steel bands + spikes along +Z (0..0.96m)!
# -----------------------------------------------------------------------------
def build_weapon_bat():
    clear_scene()
    col = bpy.context.scene.collection

    m_wood = make_mat("bat_hickory", 0xD48A42, roughness=0.44, coat=0.35)
    m_grip = make_mat("bat_grip", 0x1A1D26, roughness=0.78)
    m_tape = make_mat("bat_red_tape", 0xDE263C, roughness=0.62)
    m_iron = make_mat("bat_iron", 0x2F3644, metallic=0.82, roughness=0.32)
    m_spike = make_mat("bat_spike", 0xDCE4F0, metallic=0.94, roughness=0.16)
    m_gold = make_mat("bat_accent", 0xF5B628, metallic=0.72, roughness=0.26)

    p = SubsurfPart("Weapon_Bat", pivot=(0.0, 0.0, 0.0))

    # True 32-segment turned baseball bat profile from flared knob (-0.16m) to heavy barrel (+0.92m)!
    bat_prof = [
        (0.026, -0.165),
        (0.036, -0.155),
        (0.035, -0.138),
        (0.021, -0.122),  # grip choke
        (0.022,  0.000),  # palm center (0,0,0)
        (0.024,  0.140),  # upper grip
        (0.030,  0.260),  # taper start
        (0.044,  0.420),  # mid barrel
        (0.056,  0.600),  # heavy sweet-spot
        (0.060,  0.760),  # peak barrel diameter (12cm bold game readability!)
        (0.058,  0.865),
        (0.046,  0.905),
        (0.022,  0.922),
    ]
    add_lathe_z(p, bat_prof, m_wood, segs=32)

    # Ribbed dark leather grip sleeve + helical crimson athletic grip tape!
    grip_prof = [
        (0.0235, -0.120),
        (0.0245,  0.000),
        (0.0260,  0.135),
        (0.0240,  0.145),
    ]
    add_lathe_z(p, grip_prof, m_grip, segs=28)
    tape_pts = []
    for i in range(44):
        t = i / 43.0
        z = -0.11 + t * 0.24
        r = 0.024 + t * 0.0028
        a = t * 6.5 * 2.0 * math.pi
        tape_pts.append((math.cos(a) * r, math.sin(a) * r, z))
    p.tube(tape_pts, [0.0045] * len(tape_pts), m_tape, segs=8)

    # Gold machined knob cap & hazard collar ring
    p.cyl((0.0, 0.0, -0.166), 0.030, 0.024, 0.012, m_gold, axis="Z", segs=24)
    p.cyl((0.0, 0.0, 0.36), 0.0405, 0.0435, 0.042, m_tape, axis="Z", segs=28)

    # Twin heavy riveted dark-iron combat reinforcing bands around sweet-spot barrel!
    for zb, rb in ((0.56, 0.057), (0.76, 0.062)):
        p.cyl((0.0, 0.0, zb), rb, rb, 0.058, m_iron, axis="Z", segs=28, edge_split_deg=50.0)
        # 5 Forged Conical Steel Road-Rash Spikes radiating boldly around each band!
        n_sp = 5
        ang_off = 0.0 if zb < 0.65 else math.pi / n_sp
        for k in range(n_sp):
            a = (2.0 * math.pi * k) / n_sp + ang_off
            ca, sa = math.cos(a), math.sin(a)
            p_base = Vector((ca * (rb - 0.006), sa * (rb - 0.006), zb))
            p_tip = Vector((ca * (rb + 0.072), sa * (rb + 0.072), zb + 0.008))
            p.tube([tuple(p_base), tuple(p_base.lerp(p_tip, 0.22)), tuple(p_tip)], [0.015, 0.012, 0.002], m_spike, segs=12)

    # Heavy dome steel end-cap with center bolt spike!
    p.cyl((0.0, 0.0, 0.905), 0.048, 0.024, 0.028, m_iron, axis="Z", segs=24)
    p.cyl((0.0, 0.0, 0.945), 0.015, 0.0025, 0.056, m_spike, axis="Z", segs=14)

    p.finish(col)
    return export_glb("weapon_bat.glb", export_skins=False)


# -----------------------------------------------------------------------------
# WEAPON 2: HEAVY FORGED INTERLOCKING STEEL CHAIN & SPIKED FLAIL (`weapon_chain.glb`)
# Origin (0,0,0) = leather biker whip handle; 11 true interlocking steel links -> spiked wrecking weight!
# -----------------------------------------------------------------------------
def build_weapon_chain():
    clear_scene()
    col = bpy.context.scene.collection

    m_steel = make_mat("chain_steel", 0xB8C5D6, metallic=0.92, roughness=0.22)
    m_dark = make_mat("chain_iron", 0x262C38, metallic=0.84, roughness=0.34)
    m_grip = make_mat("chain_grip", 0x1A1D26, roughness=0.76)
    m_wrap = make_mat("chain_red", 0xE0283E, roughness=0.58)
    m_glow = make_mat("chain_glow", 0xFF4238, roughness=0.18, emission_hex=0xFF3224, emission_strength=1.8)

    p = SubsurfPart("Weapon_Chain", pivot=(0.0, 0.0, 0.0))

    # Heavy knurled biker grip handle at (0,0,0) + hand-guard pommel + forged steel D-shackle!
    p.cyl((0.0, 0.0, -0.01), 0.026, 0.028, 0.21, m_grip, axis="Z", segs=24)
    for zg in (-0.06, 0.0, 0.06):
        p.cyl((0.0, 0.0, zg), 0.0295, 0.0295, 0.018, m_wrap, axis="Z", segs=24)
    p.cyl((0.0, 0.0, -0.12), 0.036, 0.032, 0.028, m_dark, axis="Z", segs=22)
    p.cyl((0.0, 0.0, 0.105), 0.038, 0.034, 0.032, m_dark, axis="Z", segs=22)
    add_torus_to_part(p, (0.0, 0.0, 0.145), 0.028, 0.036, 0.010, m_steel, rot=(0.0, 0.0, 0.0), maj_s=22, min_s=10)

    # 10 TRUE INTERLOCKING 3D FORGED OVAL STEEL CHAIN LINKS sweeping in a fierce dynamic whip curve!
    n_links = 10
    cur_pos = Vector((0.0, 0.0, 0.215))
    step_z = 0.078
    for i in range(n_links):
        t = i / (n_links - 1)
        # Subtle energetic S-whip curve along -Y so it looks alive even at rest!
        y_off = -math.sin(t * math.pi * 0.85) * 0.095
        x_off = math.sin(t * math.pi * 1.4) * 0.022
        l_pos = Vector((x_off, y_off, cur_pos.z + i * step_z))
        # Alternate every link by 90° around Z so links physically interlock!
        rot_z = 0.0 if (i % 2 == 0) else math.pi * 0.5
        pitch_x = -0.18 * math.cos(t * math.pi * 0.85)
        link_mat = m_steel if (i % 2 == 0) else m_dark
        add_torus_to_part(
            p,
            tuple(l_pos),
            major_rx=0.026,
            major_rz=0.048,
            minor_r=0.0125,
            mat=link_mat,
            rot=(pitch_x, 0.0, rot_z),
            maj_s=22,
            min_s=10,
        )

    # HEAVY FORGED SPIKED WRECKING HEAD / LOCK-FLAIL AT WHIPPING TIP (`z ≈ 1.04m`)!
    head_c = Vector((0.015, -0.045, cur_pos.z + n_links * step_z + 0.055))
    # Main heavy forged faceted iron sphere/octa-ball
    bm_s = bmesh.new()
    bmesh.ops.create_uvsphere(bm_s, u_segments=24, v_segments=16, radius=0.088)
    bmesh.ops.transform(bm_s, matrix=Matrix.Translation(head_c), verts=bm_s.verts)
    p._finalize_sub(bm_s, m_dark, subsurf=0, smooth=True)

    # Equatorial glowing crimson warning collar band + brushed steel collar!
    p.cyl(tuple(head_c), 0.092, 0.092, 0.026, m_glow, axis="Z", segs=24)
    p.cyl(tuple(head_c + Vector((0, 0, -0.082))), 0.036, 0.048, 0.042, m_steel, axis="Z", segs=20)

    # 10 Forged Sharp Conical Steel Flail Spikes radiating in 3D from the wrecking ball!
    spike_dirs = [
        Vector((0, 0, 1)),
        Vector((1, 0, 0)), Vector((-1, 0, 0)), Vector((0, 1, 0)), Vector((0, -1, 0)),
        Vector((0.7, 0.7, 0.65)).normalized(),
        Vector((-0.7, 0.7, 0.65)).normalized(),
        Vector((0.7, -0.7, 0.65)).normalized(),
        Vector((-0.7, -0.7, 0.65)).normalized(),
    ]
    for sd in spike_dirs:
        p0 = head_c + sd * 0.072
        p1 = head_c + sd * 0.165
        p.tube([tuple(p0), tuple(p0.lerp(p1, 0.25)), tuple(p1)], [0.020, 0.016, 0.0025], m_steel, segs=12)

    p.finish(col)
    return export_glb("weapon_chain.glb", export_skins=False)


# -----------------------------------------------------------------------------
# BONUS WEAPON 3: HEAVY RED CAST-IRON BIKER PIPE WRENCH (`weapon_wrench.glb`)
# -----------------------------------------------------------------------------
def build_weapon_wrench():
    clear_scene()
    col = bpy.context.scene.collection

    m_red = make_mat("wr_red", 0xD9232E, metallic=0.28, roughness=0.38, coat=0.45)
    m_steel = make_mat("wr_steel", 0xC8D2E0, metallic=0.92, roughness=0.20)
    m_dark = make_mat("wr_dark", 0x202530, metallic=0.65, roughness=0.38)
    m_grip = make_mat("wr_grip", 0x161922, roughness=0.80)

    p = SubsurfPart("Weapon_Wrench", pivot=(0.0, 0.0, 0.0))

    # Contoured rubber grip + heavy I-beam red cast-iron wrench shaft (origin at grip center!)
    p.box((0.0, 0.0, 0.02), (0.044, 0.056, 0.28), m_grip, bevel=0.014, subsurf=1)
    p.box((0.0, 0.0, 0.42), (0.036, 0.068, 0.56), m_red, bevel=0.010, subsurf=1)
    # Recessed I-beam side rib
    p.box((0.0, 0.0, 0.40), (0.044, 0.032, 0.44), m_dark, bevel=0.006)
    # Jaw collar housing + knurled steel adjusting nut!
    p.box((0.0, -0.02, 0.72), (0.062, 0.12, 0.14), m_red, bevel=0.014, subsurf=1)
    p.cyl((0.0, -0.03, 0.69), 0.034, 0.034, 0.065, m_steel, axis="Z", segs=20)
    # Fixed lower serrated steel jaw + heavy L-shaped upper movable steel jaw!
    p.box((0.0, -0.075, 0.77), (0.046, 0.12, 0.056), m_steel, bevel=0.008, subsurf=1)
    p.box((0.0, 0.02, 0.85), (0.044, 0.058, 0.19), m_steel, bevel=0.008, subsurf=1)
    p.box((0.0, -0.065, 0.91), (0.048, 0.155, 0.065), m_steel, bevel=0.010, subsurf=1)
    # Lanyard hanging hole at bottom pommel
    add_torus_to_part(p, (0.0, 0.0, -0.145), 0.024, 0.024, 0.009, m_red, rot=(0.0, 0.0, 0.0), maj_s=18, min_s=8)

    p.finish(col)
    return export_glb("weapon_wrench.glb", export_skins=False)


def main():
    print("=== Building High-Poly Riding Combat Weapons ===")
    build_weapon_fist()
    build_weapon_bat()
    build_weapon_chain()
    build_weapon_wrench()
    print("=== ALL 4 COMBAT WEAPONS EXPORTED SUCCESSFULLY ===")


if __name__ == "__main__":
    main()
