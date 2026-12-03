"""Realistic human riders built with MIT ICT-FaceKit heads and seamless garment shells:
  - 03 胃袋良子 (with char_jacket / char_pants / char_boots slots for Meituan AI recolor)
  - 05 范小勤 (street eating/spinning kid with puffed cheeks, buzz cut, open dark zip jacket + red tee)
  - 11 马大帅 (dark 8-panel cap, browline glasses + cord, chestnut-brown blazer, red tie, blue pens)
"""

from __future__ import annotations

import math

import numpy as np
from mathutils import Vector

from rebuild_riders import VoxelVolume, clamp01, hex_rgb_lin, make_packed_image_mat, mix_rgb, smoothstep


# ---------------------------------------------------------------------------
# 03 胃袋良子 — Big belly white tee, black shorts, beige slides, happy squint
# ---------------------------------------------------------------------------
def build_liangzi(r):
    r.shoulder_rx = 0.255
    r.arm_r = 0.105
    r.hip_z = 0.84

    skin_hex = 0xD69672
    skin_mat = r.mat("Liangzi_Skin", skin_hex, roughness=0.66)
    tee_mat = r.mat("char_jacket", 0xF2F3F5, roughness=0.76)
    shorts_mat = r.mat("char_pants", 0x1F2228, roughness=0.78)
    slide_mat = r.mat("char_boots", 0xDDD3C0, roughness=0.62)
    hair_mat = r.mat("Liangzi_Hair", 0x181616, roughness=0.82)
    badge_mat = r.mat("Liangzi_Badge", 0x262930, roughness=0.58)
    mic_mat = r.mat("Liangzi_Mic", 0x14161A, roughness=0.35, metal=0.2)

    # 1. ICT-FaceKit head sculpted into round, wide, chubby-cheeked smiling Liangzi
    def sculpt_liangzi(pt):
        x, y, z = float(pt[0]), float(pt[1]), float(pt[2])
        # Wider round face & fuller lower cheeks + double chin
        x *= 1.15 + 0.12 * math.exp(-((z + 2.5) / 5.5) ** 2)
        y *= 1.04
        # Plump cheeks outward and slightly forward
        cheek = math.exp(-0.5 * (((abs(x) - 5.2) / 3.4) ** 2 + ((z + 1.5) / 3.6) ** 2))
        x += math.copysign(1.35 * cheek, x)
        y -= 0.75 * cheek
        # Double-chin fullness
        chin_f = math.exp(-0.5 * ((x / 5.4) ** 2 + ((z + 8.5) / 3.2) ** 2)) * smoothstep(-3.0, -10.0, y)
        y -= 1.85 * chin_f
        z -= 0.95 * chin_f
        # Thicker neck
        if z < -7.5:
            nt = smoothstep(-7.5, -13.5, z)
            x *= 1.0 + 0.34 * nt
            y = y * (1.0 + 0.28 * nt) - 0.8 * nt
        return (x, y, z)

    def hairline_liangzi(lx, ly, lz):
        # Clean short temple fade on sides/back
        if lz > 7.4 and ly > -8.5:
            return smoothstep(7.4, 9.2, lz) * 0.92
        if ly > -1.0 and lz > 0.5:
            return smoothstep(0.5, 4.5, lz) * smoothstep(-1.0, 2.0, ly) * 0.65
        return 0.0

    r.add_ict_head(
        "Liangzi_Head",
        center=(0.0, -0.044, 1.675),
        scale=(0.0132, 0.0128, 0.0126),
        expressions={
            "eyeSquint_L": 0.65,
            "eyeSquint_R": 0.65,
            "cheekRaiser_L": 0.58,
            "cheekRaiser_R": 0.58,
            "jawOpen": 0.40,
            "mouthSmile_L": 0.45,
            "mouthSmile_R": 0.45,
            "mouthLowerDown_L": 0.25,
            "mouthLowerDown_R": 0.25,
            "cheekPuff_L": 0.28,
            "cheekPuff_R": 0.28,
        },
        sculpt_fn=sculpt_liangzi,
        skin_hex=skin_hex,
        lip_hex=0xB86D63,
        brow_hex=0x1B1614,
        cheek_blush=0.22,
        iris_hex=0x26150B,
        hairline_fn=hairline_liangzi,
        hair_hex=0x1C1918,
        decimate=0.45,
        neck_bottom_z=1.39,
    )

    # 3D short textured crew-cut hair cap fully covering top crown with dark fade
    vol_hair = VoxelVolume()
    vol_hair.loft(
        [
            (1.750, 0.136, 0.136, -0.028),
            (1.792, 0.144, 0.148, -0.034),
            (1.835, 0.134, 0.140, -0.036),
            (1.872, 0.095, 0.102, -0.036),
        ],
        segs=28,
        subdivisions=3,
        shape=lambda a, p: (
            p[0],
            p[1] + (0.014 if math.sin(a) < -0.35 else 0.0),
            p[2] + (0.004 * math.sin(a * 13) * math.cos(p[2] * 44) if p[2] > 1.77 else 0.0),
        ),
    )
    r.build_voxel_part("Liangzi_CrewCut", vol_hair, hair_mat, "Head", voxel_size=0.0065, smooth_iters=6, decimate_ratio=0.58)

    # 2. Seamless skin forearms + lower legs/feet
    vol_skin = VoxelVolume()
    for side in ("L", "R"):
        p_el = r.anc[f"LowerArm.{side}"]
        p_ha = r.anc[f"Hand.{side}"]
        p_sh = r.anc[f"UpperArm.{side}"]
        vol_skin.tube(
            [p_sh.lerp(p_el, 0.45), p_el, p_el.lerp(p_ha, 0.52), p_ha],
            [0.084, 0.078, 0.068, 0.056],
            segs=18,
        )
        p_up = r.anc[f"UpperLeg.{side}"]
        p_kn = r.anc[f"LowerLeg.{side}"]
        p_ft = r.anc[f"Foot.{side}"]
        vol_skin.tube(
            [Vector((p_up.x, p_up.y, 0.64)), p_kn, p_kn.lerp(p_ft, 0.5), Vector((p_ft.x, p_ft.y, 0.06))],
            [0.092, 0.084, 0.072, 0.062],
            segs=18,
        )
        # Bare foot inside sandal
        vol_skin.sphere((p_ft.x, p_ft.y - 0.045, 0.042), (0.066, 0.115, 0.036), segs=18, rings=12)
    r.build_voxel_part("Liangzi_Limbs", vol_skin, skin_mat, voxel_size=0.012, smooth_iters=8, decimate_ratio=0.55)

    # 3. Seamless Big-Belly Oversized White T-Shirt (char_jacket — Meituan AI recolorable!)
    vol_tee = VoxelVolume()
    vol_tee.loft(
        [
            (0.79, 0.275, 0.255, -0.105),
            (0.86, 0.315, 0.305, -0.135),
            (0.98, 0.335, 0.335, -0.155),  # Iconic big round 大胃袋 belly!
            (1.12, 0.310, 0.295, -0.125),
            (1.25, 0.275, 0.225, -0.078),
            (1.36, 0.245, 0.175, -0.052),
            (1.43, 0.145, 0.125, -0.045),
        ],
        segs=36,
        subdivisions=3,
    )
    # Wide relaxed short sleeves fused seamlessly into shoulders!
    vol_tee.add_arms(r.anc, r_sh=0.112, r_el=0.096, r_wr=0.090, inset_x=0.14, z_drop=0.018, end_t=0.20)
    r.build_voxel_part(
        "Liangzi_TShirt",
        vol_tee,
        tee_mat,
        voxel_size=0.013,
        smooth_iters=10,
        decimate_ratio=0.50,
        clip_z_min=0.835,
        solidify=0.009,
    )

    # Crisp crew-neck collar rib, subtle chest logo print & black clip-on lapel mic
    r.loft(
        "Liangzi_Collar",
        [(1.418, 0.108, 0.102, -0.048), (1.448, 0.102, 0.096, -0.046)],
        tee_mat,
        "Chest",
        segments=28,
        subdivisions=2,
        caps=False,
    )
    r.ellipsoid("Liangzi_Mic", (-0.012, -0.258, 1.322), (0.010, 0.009, 0.022), mic_mat, "Chest", rotation=(0.32, 0.0, 0.18))
    r.ellipsoid("Liangzi_ChestMark", (0.045, -0.242, 1.326), (0.020, 0.005, 0.016), badge_mat, "Chest")

    # 4. Seamless Black Athletic Shorts (char_pants — Meituan AI recolorable!)
    vol_shorts = VoxelVolume()
    vol_shorts.sphere((0.0, -0.065, 0.87), (0.265, 0.220, 0.135), segs=24, rings=16)
    for side in ("L", "R"):
        p_up = r.anc[f"UpperLeg.{side}"]
        p_kn = r.anc[f"LowerLeg.{side}"]
        vol_shorts.tube(
            [Vector((p_up.x * 0.94, p_up.y - 0.01, 0.92)), p_up, p_up.lerp(p_kn, 0.86)],
            [0.128, 0.122, 0.108],
            segs=20,
        )
    r.build_voxel_part(
        "Liangzi_Shorts",
        vol_shorts,
        shorts_mat,
        voxel_size=0.012,
        smooth_iters=9,
        decimate_ratio=0.52,
        clip_z_min=0.565,
        solidify=0.008,
    )

    # 5. Beige Slide Sandals (char_boots — Meituan AI recolorable!)
    for side in ("L", "R"):
        fx = r.anc[f"Foot.{side}"].x
        fy = r.anc[f"Foot.{side}"].y
        # Thick cushioned slide sole
        r.loft(
            f"Liangzi_SlideSole_{side}",
            [(0.000, 0.078, 0.138, fy - 0.032, fx), (0.024, 0.082, 0.142, fy - 0.032, fx)],
            slide_mat,
            f"Foot.{side}",
            segments=24,
            subdivisions=2,
        )
        # Wide rounded upper sandal strap over midfoot
        r.loft(
            f"Liangzi_SlideStrap_{side}",
            [
                (0.022, 0.084, 0.062, fy - 0.035, fx),
                (0.062, 0.082, 0.058, fy - 0.038, fx),
                (0.086, 0.064, 0.048, fy - 0.038, fx),
            ],
            slide_mat,
            f"Foot.{side}",
            segments=24,
            subdivisions=2,
        )

    # 6. Grip.L / Grip.R Hands
    r.hands(skin_mat, scale=1.02)

    # 7. Display-only ceramic bowl of glossy amber-brown 焖子 + chopsticks (studio showcase only!)
    bowl_mat = r.mat("Menzi_Bowl", 0xF3EFE8, roughness=0.18, coat=0.55)
    sauce_mat = r.mat("Menzi_Sauce", 0x6F3312, roughness=0.22, coat=0.75)
    cube_mat = r.mat("Menzi_Cube", 0xB87338, roughness=0.25, coat=0.65)
    stick_mat = r.mat("Menzi_Chopstick", 0xD2A870, roughness=0.55)
    r.loft(
        "Menzi_Bowl",
        [(0.00, 0.044, 0.044, 0.0), (0.012, 0.050, 0.050, 0.0), (0.055, 0.088, 0.088, 0.0), (0.086, 0.104, 0.104, 0.0)],
        bowl_mat,
        None,
        segments=28,
        subdivisions=3,
    )
    r.ellipsoid("Menzi_Top", (0.0, 0.0, 0.072), (0.090, 0.090, 0.016), sauce_mat, None, segments=24, rings=12)
    for cx_c, cy_c, cz_c in ((-0.032, -0.02, 0.082), (0.025, -0.025, 0.084), (0.002, 0.022, 0.083), (-0.024, 0.028, 0.080), (0.034, 0.015, 0.081)):
        r.ellipsoid("Menzi_Piece", (cx_c, cy_c, cz_c), (0.020, 0.016, 0.012), cube_mat, None, segments=14, rings=10)
    r.sweep("Menzi_Chopstick_1", [(-0.075, -0.04, 0.085), (0.115, 0.04, 0.102)], [0.004, 0.0025], stick_mat, None, segments=8)
    r.sweep("Menzi_Chopstick_2", [(-0.070, -0.02, 0.088), (0.118, 0.06, 0.106)], [0.004, 0.0025], stick_mat, None, segments=8)


# ---------------------------------------------------------------------------
# 05 范小勤 — Kid proportions, prominent buzzed forehead, puffed munching cheeks,
#             open dark zip jacket over bright red tee
# ---------------------------------------------------------------------------
def build_xiaoqin(r):
    r.shoulder_rx = 0.195
    r.arm_r = 0.078
    r.hip_z = 0.85

    skin_hex = 0xCE8E6A
    skin_mat = r.mat("Xiaoqin_Skin", skin_hex, roughness=0.64)
    jacket_mat = r.mat("Xiaoqin_Jacket", 0x22262C, roughness=0.72)
    jacket_in_mat = r.mat("Xiaoqin_JacketLining", 0x353B44, roughness=0.78)
    red_tee_mat = r.mat("Xiaoqin_RedTee", 0xC82528, roughness=0.76)
    pants_mat = r.mat("Xiaoqin_Pants", 0x2B3038, roughness=0.78)
    zip_mat = r.mat("Xiaoqin_Zipper", 0xC4CAD2, roughness=0.25, metal=0.85)
    shoe_mat = r.mat("Xiaoqin_Shoe", 0x252930, roughness=0.62)
    sole_mat = r.mat("Xiaoqin_Sole", 0xECECE8, roughness=0.65)

    # 1. ICT-FaceKit head sculpted into iconic Fan Xiaoqin child likeness!
    def sculpt_xiaoqin(pt):
        x, y, z = float(pt[0]), float(pt[1]), float(pt[2])
        # Prominent high rounded kid forehead & cranium (iconic silhouette!)
        if z > 4.5:
            ft = smoothstep(4.5, 11.5, z)
            z += 2.2 * ft
            x *= 1.0 + 0.14 * ft
            y -= 1.15 * ft * smoothstep(2.0, -9.0, y)
        # Slightly shorter lower face & rounder kid jaw
        if z < -1.5:
            jt = smoothstep(-1.5, -9.5, z)
            z += 1.45 * jt
        # Puffed-out munching cheeks!
        puff = math.exp(-0.5 * (((abs(x) - 4.4) / 2.6) ** 2 + ((z + 2.2) / 2.6) ** 2)) * smoothstep(-3.0, -9.5, y)
        x += math.copysign(1.55 * puff, x)
        y -= 1.35 * puff
        # Smaller flatter kid nose bridge
        nose = math.exp(-0.5 * ((x / 1.8) ** 2 + ((z - 0.8) / 2.4) ** 2)) * smoothstep(-9.0, -12.5, y)
        y += 0.95 * nose
        # Slightly protruding cute ears
        if abs(x) > 8.6 and -3.0 < z < 4.5:
            x += math.copysign(0.75 * smoothstep(8.6, 10.5, abs(x)), x)
        return (x, y, z)

    def hairline_xiaoqin(lx, ly, lz):
        # Ultra-short buzzed hair starting high on his forehead (matching reference-05!)
        front_edge = 9.6 + 0.07 * lx * lx
        if lz > front_edge - 2.4 or ly > -2.2:
            top_m = smoothstep(front_edge - 2.0, front_edge + 1.2, lz)
            back_m = smoothstep(-2.2, 1.2, ly) * smoothstep(-3.0, 2.5, lz)
            return max(top_m, back_m) * 0.78
        return 0.0

    r.add_ict_head(
        "Xiaoqin_Head",
        center=(0.0, -0.044, 1.665),
        scale=(0.0136, 0.0134, 0.0130),
        expressions={
            "cheekPuff_L": 0.82,
            "cheekPuff_R": 0.72,
            "mouthPucker": 0.55,
            "mouthPress_L": 0.50,
            "mouthPress_R": 0.50,
            "mouthShrugLower": 0.42,
            "mouthRight": 0.25,
            "eyeSquint_L": 0.48,
            "eyeSquint_R": 0.48,
            "browDown_L": 0.28,
            "browDown_R": 0.28,
        },
        sculpt_fn=sculpt_xiaoqin,
        skin_hex=skin_hex,
        lip_hex=0xB4655C,
        brow_hex=0x231A16,
        cheek_blush=0.28,
        iris_hex=0x22130A,
        hairline_fn=hairline_xiaoqin,
        hair_hex=0x241F1D,
        decimate=0.45,
        neck_bottom_z=1.39,
    )

    # 2. Inner bright red crewneck T-shirt (smooth torso core visible through open zip jacket)
    vol_tee = VoxelVolume()
    vol_tee.loft(
        [
            (0.86, 0.168, 0.125, -0.046),
            (1.06, 0.165, 0.124, -0.044),
            (1.26, 0.175, 0.128, -0.044),
            (1.38, 0.155, 0.112, -0.044),
            (1.425, 0.095, 0.088, -0.044),
        ],
        segs=32,
        subdivisions=2,
    )
    r.build_voxel_part("Xiaoqin_RedTee", vol_tee, red_tee_mat, voxel_size=0.012, smooth_iters=8, decimate_ratio=0.52)

    # 3. Seamless Open Charcoal-Black Zip Jacket (left & right front panels + back + seamless sleeves!)
    vol_jkt = VoxelVolume()
    # Back + sides of jacket leaving crisp open chest channel for red tee
    vol_jkt.loft(
        [
            (0.84, 0.192, 0.145, -0.036),
            (1.05, 0.190, 0.145, -0.034),
            (1.28, 0.205, 0.148, -0.035),
            (1.39, 0.188, 0.132, -0.036),
            (1.43, 0.125, 0.105, -0.025),
        ],
        segs=36,
        subdivisions=3,
        shape=lambda a, p: (
            p[0],
            # Indent front center smoothly behind the red tee so the red tee shows crisply in the open V!
            p[1] + 0.068 * math.exp(-((p[0] / 0.072) ** 2)) if math.sin(a) < -0.35 else p[1],
            p[2],
        ),
    )
    # Raised structured left & right front jacket lapels/edges framing the red tee
    for sgn in (-1.0, 1.0):
        vol_jkt.tube(
            [
                (sgn * 0.090, -0.152, 0.87),
                (sgn * 0.096, -0.155, 1.08),
                (sgn * 0.102, -0.156, 1.28),
                (sgn * 0.092, -0.135, 1.40),
                (sgn * 0.088, -0.060, 1.45),
            ],
            [0.032, 0.034, 0.036, 0.034, 0.030],
            segs=16,
        )
    # Seamless jacket sleeves fused into shoulders
    vol_jkt.add_arms(r.anc, r_sh=0.086, r_el=0.074, r_wr=0.060, inset_x=0.11, z_drop=0.012, end_t=0.92)
    r.build_voxel_part(
        "Xiaoqin_Jacket",
        vol_jkt,
        jacket_mat,
        voxel_size=0.012,
        smooth_iters=9,
        decimate_ratio=0.50,
        clip_z_min=0.855,
        solidify=0.008,
    )

    # Relaxed hood collar resting behind neck + crisp silver zipper tracks
    r.loft(
        "Xiaoqin_HoodCollar",
        [
            (1.375, 0.135, 0.110, 0.018),
            (1.435, 0.142, 0.120, 0.024),
            (1.475, 0.125, 0.105, 0.032),
        ],
        jacket_in_mat,
        "Chest",
        segments=28,
        subdivisions=2,
        shape=lambda a, p: (p[0], max(p[1], -0.065), p[2]),
    )
    for sgn in (-1.0, 1.0):
        r.sweep(
            f"Xiaoqin_Zip_{'L' if sgn > 0 else 'R'}",
            [(sgn * 0.068, -0.172, 0.87), (sgn * 0.072, -0.174, 1.12), (sgn * 0.076, -0.172, 1.35)],
            0.0055,
            zip_mat,
            r.organic_weights,
            segments=8,
        )

    # 4. Seamless Dark Charcoal Trousers (ZERO square hip ledges!)
    vol_pants = VoxelVolume()
    vol_pants.add_legs(r.anc, r_hip=0.095, r_knee=0.080, r_ank=0.066, top_z=0.95, bot_z=0.075, pelvis_rx=0.180, pelvis_ry=0.132)
    r.build_voxel_part("Xiaoqin_Pants", vol_pants, pants_mat, voxel_size=0.012, smooth_iters=10, decimate_ratio=0.50)

    # 5. Clean Sneakers & Hands
    r.shoe_pair("Xiaoqin_Shoes", shoe_mat, sole_mat=sole_mat, width=0.068, length_front=0.138, length_back=0.074, height=0.088)
    r.hands(skin_mat, scale=0.94)


# ---------------------------------------------------------------------------
# 11 马大帅 — Dark 8-panel cap, browline glasses + cord, chestnut blazer,
#             wide pointed lapels, white shirt, red patterned tie, 2 blue pens
# ---------------------------------------------------------------------------
def build_madashuai(r):
    r.shoulder_rx = 0.215
    r.arm_r = 0.086
    r.hip_z = 0.84

    skin_hex = 0xD99B78
    skin_mat = r.mat("Ma_Skin", skin_hex, roughness=0.64)
    cap_mat = r.mat("Ma_Cap", 0x1A222E, roughness=0.78)
    cap_seam_mat = r.mat("Ma_CapSeam", 0x10161F, roughness=0.84)
    hair_mat = r.mat("Ma_Hair", 0x181515, roughness=0.82)
    coat_mat = r.mat("Ma_Coat", 0x8C5950, roughness=0.72)  # Exact chestnut-rose-brown blazer!
    coat_dark_mat = r.mat("Ma_CoatShade", 0x73463F, roughness=0.76)
    shirt_mat = r.mat("Ma_Shirt", 0xECEFF4, roughness=0.68)
    pants_mat = r.mat("Ma_Pants", 0x222A38, roughness=0.78)
    button_mat = r.mat("Ma_Button", 0x1B1D22, roughness=0.25, coat=0.4)
    pen_blue_mat = r.mat("Ma_PenBlue", 0x265492, roughness=0.32, coat=0.4)
    pen_clip_mat = r.mat("Ma_PenClip", 0xC8D0DC, roughness=0.22, metal=0.85)
    brow_frame_mat = r.mat("Ma_GlassesTop", 0x181718, roughness=0.28, coat=0.35)
    wire_frame_mat = r.mat("Ma_GlassesWire", 0xC4C8CE, roughness=0.22, metal=0.88)
    cord_mat = r.mat("Ma_GlassesCord", 0x15161A, roughness=0.75)
    shoe_mat = r.mat("Ma_Shoe", 0x1E2026, roughness=0.38, coat=0.35)

    # Red patterned necktie texture (subtle white/gold diamond dots on deep crimson!)
    tie_tex = np.zeros((128, 64, 4), dtype=np.float32)
    tie_tex[..., :3] = (0.62, 0.14, 0.13)
    tie_tex[..., 3] = 1.0
    yy, xx = np.mgrid[0:128, 0:64]
    pat = (((yy % 14) - 7) ** 2 + ((xx % 14) - 7) ** 2) < 5.5
    tie_tex[pat, :3] = (0.92, 0.86, 0.78)
    tie_mat = make_packed_image_mat("Ma_Tie", tie_tex, roughness=0.45, coat=0.18)

    # 1. ICT-FaceKit head sculpted into lean Northeast Zhao Benshan / Ma Dashuai likeness!
    def sculpt_ma(pt):
        x, y, z = float(pt[0]), float(pt[1]), float(pt[2])
        # Slightly narrower, longer lean middle-aged face
        x *= 0.94
        z *= 1.05
        # Subtle cheekbones & lean lower jaw
        if z < -3.5:
            jt = smoothstep(-3.5, -10.5, z)
            x *= 1.0 - 0.08 * jt
            y -= 0.45 * jt * smoothstep(-4.0, -10.0, y)
        return (x, y, z)

    def mustache_ma(lx, ly, lz):
        # Trim short dark Northeast mustache cleanly on upper lip
        return (
            math.exp(-0.5 * ((lx / 2.25) ** 2 + ((lz + 1.85) / 0.52) ** 2))
            * smoothstep(-8.8, -10.2, ly)
            * 0.68
        )

    def hairline_ma(lx, ly, lz):
        if ly > -5.5 and lz > 1.0:
            return smoothstep(-5.5, -2.5, ly) * smoothstep(1.0, 4.5, lz) * 0.85
        return 0.0

    r.add_ict_head(
        "Ma_Head",
        center=(0.0, -0.044, 1.675),
        scale=(0.0124, 0.0126, 0.0126),
        expressions={
            "eyeSquint_L": 0.55,
            "eyeSquint_R": 0.55,
            "cheekRaiser_L": 0.42,
            "cheekRaiser_R": 0.42,
            "mouthSmile_L": 0.46,
            "mouthSmile_R": 0.46,
            "jawOpen": 0.28,
            "mouthUpperUp_L": 0.36,
            "mouthUpperUp_R": 0.36,
            "mouthLowerDown_L": 0.14,
            "mouthLowerDown_R": 0.14,
        },
        sculpt_fn=sculpt_ma,
        skin_hex=skin_hex,
        lip_hex=0xB86A60,
        brow_hex=0x161312,
        cheek_blush=0.16,
        stubble=0.12,
        mustache_fn=mustache_ma,
        iris_hex=0x24140B,
        hairline_fn=hairline_ma,
        hair_hex=0x181515,
        decimate=0.45,
        neck_bottom_z=1.39,
    )

    # Slim sideburns flush against temples under cap (no bulky ear ovals!)
    for sgn in (-1.0, 1.0):
        r.ellipsoid(
            f"Ma_Sideburn_{'L' if sgn > 0 else 'R'}",
            (sgn * 0.104, -0.044, 1.722),
            (0.008, 0.032, 0.030),
            hair_mat,
            "Head",
            segments=12,
            rings=8,
        )

    # 2. Classic 8-Panel Dark Navy-Charcoal Flat Newsboy Cap (slight stylish tilt like reference-11!)
    r.loft(
        "Ma_CapCrown",
        [
            (1.766, 0.126, 0.140, -0.042),
            (1.798, 0.156, 0.170, -0.036),
            (1.840, 0.150, 0.164, -0.034),
            (1.876, 0.100, 0.112, -0.032),
            (1.890, 0.028, 0.030, -0.032),
        ],
        cap_mat,
        "Head",
        segments=32,
        subdivisions=3,
        shape=lambda a, p: (
            p[0] + (p[2] - 1.77) * (-0.10) + 0.004 * abs(math.cos(a * 4.0)),
            p[1] + (p[2] - 1.77) * 0.06,
            p[2],
        ),
    )
    # 8-panel cap seams & top button
    r.ellipsoid("Ma_CapButton", (-0.012, -0.025, 1.894), (0.014, 0.014, 0.008), cap_seam_mat, "Head", segments=12, rings=8)
    # Stitched front cap brim / visor
    r.loft(
        "Ma_CapBrim",
        [
            (1.760, 0.118, 0.116, -0.095),
            (1.772, 0.122, 0.120, -0.088),
        ],
        cap_seam_mat,
        "Head",
        segments=24,
        subdivisions=2,
        shape=lambda a, p: (p[0], min(p[1], -0.065), p[2] - 0.010 * max(0.0, -math.sin(a))),
    )

    # 3. Browline Half-Rim Glasses + Black Glasses Cord!
    ez = 1.716
    ey = -0.168
    for sgn in (-1.0, 1.0):
        ex = sgn * 0.041
        # Upper thick black browline bar
        r.sweep(
            f"Ma_BrowBar_{'L' if sgn > 0 else 'R'}",
            [
                (ex - sgn * 0.027, ey + 0.004, ez + 0.014),
                (ex, ey - 0.002, ez + 0.018),
                (ex + sgn * 0.029, ey + 0.008, ez + 0.013),
            ],
            0.0038,
            brow_frame_mat,
            "Head",
            segments=10,
        )
        # Thin silver lower half-rim loop
        pts_rim = []
        for k in range(13):
            t = k / 12.0
            ang = math.pi * (0.08 + 0.84 * t)
            rx_g = ex + sgn * 0.028 * math.cos(ang)
            rz_g = ez + 0.012 - 0.030 * math.sin(ang)
            ry_g = ey + 0.004 * (math.cos(ang) ** 2)
            pts_rim.append((rx_g, ry_g, rz_g))
        r.sweep(f"Ma_LowerRim_{'L' if sgn > 0 else 'R'}", pts_rim, 0.0018, wire_frame_mat, "Head", segments=8)
        # Temple arm back to ear
        r.sweep(
            f"Ma_Temple_{'L' if sgn > 0 else 'R'}",
            [(ex + sgn * 0.029, ey + 0.008, ez + 0.012), (sgn * 0.110, -0.095, ez + 0.010), (sgn * 0.114, -0.032, ez - 0.002)],
            0.0022,
            wire_frame_mat,
            "Head",
            segments=8,
        )
        # Iconic black glasses cord looping down beside jaw onto collar!
        r.sweep(
            f"Ma_Cord_{'L' if sgn > 0 else 'R'}",
            [
                (sgn * 0.096, -0.118, ez + 0.006),
                (sgn * 0.116, -0.102, 1.625),
                (sgn * 0.112, -0.112, 1.540),
                (sgn * 0.072, -0.125, 1.495),
                (sgn * 0.045, -0.115, 1.472),
            ],
            0.0026,
            cord_mat,
            lambda p: {"Head": smoothstep(1.48, 1.62, p[2]), "Chest": 1.0 - smoothstep(1.48, 1.62, p[2])},
            segments=8,
        )
    # Silver nose bridge
    r.sweep("Ma_Bridge", [(-0.014, ey, ez + 0.010), (0.0, ey - 0.004, ez + 0.012), (0.014, ey, ez + 0.010)], 0.0022, wire_frame_mat, "Head", segments=8)

    # 4. Crisp White Dress Shirt Front V + Collar + Red Patterned Tie
    r.loft(
        "Ma_ShirtV",
        [
            (1.24, 0.088, 0.078, -0.088),
            (1.36, 0.105, 0.092, -0.074),
            (1.445, 0.092, 0.086, -0.048),
        ],
        shirt_mat,
        "Chest",
        segments=24,
        subdivisions=2,
    )
    # Shirt collar wings
    for sgn in (-1.0, 1.0):
        r.sweep(
            f"Ma_ShirtCollar_{'L' if sgn > 0 else 'R'}",
            [(sgn * 0.018, -0.132, 1.430), (sgn * 0.068, -0.122, 1.442), (sgn * 0.086, -0.055, 1.452)],
            (0.010, 0.022),
            shirt_mat,
            "Chest",
            segments=10,
        )
    # Red patterned tie knot + blade (solid crimson knot + patterned UV blade!)
    tie_solid = r.mat("Ma_TieCrimson", 0x9C201E, roughness=0.45, coat=0.18)
    r.ellipsoid("Ma_TieKnot", (0.0, -0.155, 1.414), (0.020, 0.014, 0.018), tie_solid, "Chest", segments=16, rings=10)
    r.loft(
        "Ma_TieBlade",
        [
            (1.275, 0.024, 0.008, -0.168),
            (1.345, 0.028, 0.008, -0.164),
            (1.405, 0.016, 0.008, -0.156),
        ],
        tie_mat,
        "Chest",
        segments=16,
        subdivisions=2,
        uv_fn=lambda a, v, pt: (0.5 + 0.45 * math.cos(a), v),
    )

    # 5. Seamless Chestnut-Rose-Brown Tailored Long Coat/Blazer (ZERO jagged vertex-color waist!)
    vol_coat = VoxelVolume()
    vol_coat.loft(
        [
            (0.69, 0.232, 0.168, -0.042),  # Generous lower coat skirt clearing hips cleanly!
            (0.84, 0.224, 0.160, -0.042),
            (1.04, 0.208, 0.150, -0.040),
            (1.24, 0.220, 0.148, -0.038),
            (1.36, 0.224, 0.142, -0.036),
            (1.425, 0.145, 0.112, -0.030),
        ],
        segs=36,
        subdivisions=3,
        shape=lambda a, p: (
            p[0],
            # Crisp V-neck opening at top center revealing white shirt & red tie!
            p[1] + 0.068 * smoothstep(1.26, 1.43, p[2]) * math.exp(-((p[0] / 0.068) ** 2)) if math.sin(a) < -0.35 else p[1],
            p[2],
        ),
    )
    vol_coat.add_arms(r.anc, r_sh=0.092, r_el=0.078, r_wr=0.064, inset_x=0.12, z_drop=0.012, end_t=0.90)
    r.build_voxel_part(
        "Ma_Blazer",
        vol_coat,
        coat_mat,
        voxel_size=0.012,
        smooth_iters=9,
        decimate_ratio=0.50,
        clip_z_min=0.715,
        solidify=0.010,
    )

    # Crisp white dress shirt cuffs peeking neatly from coat sleeves!
    for side in ("L", "R"):
        p_el = r.anc[f"LowerArm.{side}"]
        p_ha = r.anc[f"Hand.{side}"]
        r.sweep(
            f"Ma_ShirtCuff_{side}",
            [p_el.lerp(p_ha, 0.85), p_ha],
            0.056,
            shirt_mat,
            f"LowerArm.{side}",
            segments=16,
        )

    # Wide pointed blazer lapels (signature feature of reference-11.jpg!)
    for sgn in (-1.0, 1.0):
        r.sweep(
            f"Ma_Lapel_{'L' if sgn > 0 else 'R'}",
            [
                (sgn * 0.022, -0.180, 1.295),
                (sgn * 0.095, -0.172, 1.345),
                (sgn * 0.126, -0.152, 1.390),
                (sgn * 0.092, -0.072, 1.438),
            ],
            [(0.014, 0.018), (0.014, 0.042), (0.012, 0.036), (0.012, 0.024)],
            coat_mat,
            "Chest",
            segments=12,
        )

    # Vertical row of 4 glossy dark buttons down center placket
    for bz in (1.275, 1.155, 1.035, 0.915):
        r.ellipsoid(f"Ma_Btn_{bz:.2f}", (0.0, -0.194, bz), (0.015, 0.008, 0.015), button_mat, r.organic_weights, segments=14, rings=10)

    # Left-chest welt pocket (character's left = +X) with 2 blue pens clipped cleanly inside!
    r.loft(
        "Ma_ChestPocket",
        [(1.185, 0.058, 0.012, -0.184, 0.105), (1.248, 0.060, 0.014, -0.184, 0.105)],
        coat_dark_mat,
        "Chest",
        segments=16,
        subdivisions=2,
    )
    for px_off, rot_y in ((-0.014, 0.06), (0.012, -0.05)):
        r.sweep(
            f"Ma_Pen_{px_off:+.3f}",
            [(0.105 + px_off, -0.192, 1.225), (0.105 + px_off + rot_y * 0.05, -0.192, 1.298)],
            0.0055,
            pen_blue_mat,
            "Chest",
            segments=10,
        )
        r.ellipsoid(
            f"Ma_PenClip_{px_off:+.3f}",
            (0.105 + px_off + rot_y * 0.04, -0.199, 1.280),
            (0.003, 0.003, 0.016),
            pen_clip_mat,
            "Chest",
            segments=8,
            rings=6,
        )

    # 6. Seamless Dark Navy Trousers (ZERO square hip ledges!) + Leather Shoes + Hands
    vol_pants = VoxelVolume()
    vol_pants.add_legs(r.anc, r_hip=0.095, r_knee=0.082, r_ank=0.066, top_z=0.86, bot_z=0.075, pelvis_rx=0.185, pelvis_ry=0.132)
    r.build_voxel_part("Ma_Pants", vol_pants, pants_mat, voxel_size=0.012, smooth_iters=10, decimate_ratio=0.50)

    r.shoe_pair("Ma_Shoes", shoe_mat, width=0.070, length_front=0.148, length_back=0.078, height=0.090)
    r.hands(skin_mat, scale=0.98)

    # 7. Display-only dark forest-green zippered portfolio clutch bag (tucked in left hand in studio!)
    bag_mat = r.mat("Ma_Bag", 0x1D332B, roughness=0.68)
    zip_mat = r.mat("Ma_BagZip", 0xD2C8B6, roughness=0.28, metal=0.6)
    r.loft(
        "Ma_PortfolioBag",
        [(-0.15, 0.032, 0.115, 0.0), (0.15, 0.032, 0.115, 0.0)],
        bag_mat,
        None,
        segments=20,
        subdivisions=2,
    )
    r.sweep("Ma_PortfolioZip", [(0.0, -0.116, -0.145), (0.0, -0.116, 0.145)], 0.004, zip_mat, None, segments=8)
