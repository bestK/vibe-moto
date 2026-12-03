"""09 豆包 — Stylized 3D girl matching the specified Doubao icon (reference-09.png):
  - Smooth asymmetric dark-brown chin-length bob (sweeping bangs on right, tucked behind left ear)
  - Large expressive chocolate-brown eyes with winged upper eyelashes, catchlights, soft blush & coral lips
  - Textured charcoal-black crew-neck knit cardigan with silver buttons, slim dark trousers & clean shoes
  - Seamless voxel-fused feminine body & garments (zero square hip ledges or bulging shoulder tubes)
"""

from __future__ import annotations

import math

import numpy as np
from mathutils import Vector

from rebuild_riders import (
    VoxelVolume,
    clamp01,
    hex_rgb_lin,
    make_iris_texture_mat,
    make_packed_image_mat,
    mix_rgb,
    smoothstep,
)


def _make_knit_mat(name: str, base_srgb=(0.15, 0.16, 0.18), size: int = 256):
    """Subtle woven black knit sweater texture matching reference-09 cardigan."""
    yy, xx = np.mgrid[0:size, 0:size].astype(np.float32)
    weave = 0.90 + 0.12 * np.sin(xx * 0.85) * np.sin(yy * 0.85) + 0.06 * np.cos(xx * 0.42 + yy * 0.42)
    img = np.ones((size, size, 4), dtype=np.float32)
    for c in range(3):
        img[..., c] = np.clip(base_srgb[c] * weave, 0.0, 1.0)
    return make_packed_image_mat(name, img, roughness=0.82, coat=0.02)


def build_doubao(r):
    r.shoulder_rx = 0.178
    r.arm_r = 0.068
    r.hip_z = 0.85

    skin_hex = 0xEDC0A6
    skin_mat = r.mat("Doubao_Skin", skin_hex, roughness=0.52, coat=0.04)
    hair_mat = r.mat("Doubao_Hair", 0x3A2720, roughness=0.58, coat=0.08)
    hair_dark_mat = r.mat("Doubao_HairShade", 0x2E1F1A, roughness=0.60, coat=0.06)
    cardigan_mat = _make_knit_mat("Doubao_Cardigan", base_srgb=(0.145, 0.155, 0.175))
    rib_mat = r.mat("Doubao_RibTrim", 0x1D2025, roughness=0.80)
    button_mat = r.mat("Doubao_SilverButton", 0xD2D8E0, roughness=0.18, metal=0.72, coat=0.45)
    pants_mat = r.mat("Doubao_Pants", 0x2B303A, roughness=0.74)
    shoe_mat = r.mat("Doubao_Shoe", 0x1C1F26, roughness=0.35, coat=0.38)
    sole_mat = r.mat("Doubao_Sole", 0xEAEAE6, roughness=0.55)
    lash_mat = r.mat("Doubao_Lash", 0x1A110E, roughness=0.42)
    brow_mat = r.mat("Doubao_Brow", 0x3E2921, roughness=0.58)
    lip_mat = r.mat("Doubao_Lip", 0xDC7A62, roughness=0.28, coat=0.35)
    iris_mat = make_iris_texture_mat("Doubao_EyeIris", iris_hex=0x4A2614, outer_hex=0x160904, pupil_r=0.21, iris_r=0.39, glossy=True)

    # 1. Sculpted Smooth Stylized 3D Head + Graceful Natural Neck (Pixar/Doubao 3D proportions!)
    hc = Vector((0.0, -0.044, 1.655))
    vol_head = VoxelVolume()
    # Soft doll-like head with gentle tapered chin & full cute cheeks
    vol_head.sphere(
        hc,
        (0.142, 0.144, 0.150),
        segs=36,
        rings=24,
        deform=lambda p: (
            p.x * (1.0 - 0.24 * smoothstep(hc.z - 0.02, hc.z - 0.145, p.z) + 0.08 * math.exp(-((p.z - (hc.z - 0.032)) / 0.048) ** 2)),
            p.y
            # Subtle eye-socket concavity so large eyes nestle naturally
            + 0.016 * math.exp(-0.5 * (((abs(p.x) - 0.052) / 0.030) ** 2 + ((p.z - (hc.z - 0.002)) / 0.024) ** 2)) * smoothstep(-0.08, -0.15, p.y)
            # Cute delicate nose tip
            - 0.020 * math.exp(-0.5 * ((p.x / 0.015) ** 2 + ((p.z - (hc.z - 0.040)) / 0.018) ** 2)) * smoothstep(-0.12, -0.17, p.y)
            # Gentle rounded chin
            - 0.010 * math.exp(-0.5 * ((p.x / 0.032) ** 2 + ((p.z - (hc.z - 0.125)) / 0.022) ** 2)) * smoothstep(-0.08, -0.15, p.y),
            p.z,
        ),
    )
    # Graceful slender neck + smooth upper collarbone base
    vol_head.loft(
        [
            (1.375, 0.085, 0.072, -0.044),
            (1.425, 0.056, 0.054, -0.044),
            (1.485, 0.050, 0.050, -0.044),
            (1.565, 0.052, 0.052, -0.044),
        ],
        segs=24,
        subdivisions=2,
    )
    # Cute visible rounded ears (left ear prominently visible like reference-09!)
    for sgn in (-1.0, 1.0):
        vol_head.sphere((sgn * 0.145, -0.035, hc.z - 0.028), (0.026, 0.022, 0.036), rot=(0.0, 0.0, sgn * 0.22), segs=18, rings=12)

    skin_rgb = hex_rgb_lin(skin_hex)
    blush_rgb = hex_rgb_lin(0xE88A80)

    def paint_doubao_face(p: Vector, n: Vector):
        col = skin_rgb
        if p.y < -0.095:
            # Soft rosy cheek blush beneath both eyes (signature Doubao look!)
            cheek = math.exp(-0.5 * (((abs(p.x) - 0.068) / 0.034) ** 2 + ((p.z - (hc.z - 0.045)) / 0.024) ** 2))
            nose_t = math.exp(-0.5 * ((p.x / 0.016) ** 2 + ((p.z - (hc.z - 0.042)) / 0.014) ** 2))
            col = mix_rgb(col, blush_rgb, clamp01(cheek * 0.34 + nose_t * 0.12))
            # Soft warm eyelid crease
            lid = math.exp(-0.5 * (((abs(p.x) - 0.052) / 0.030) ** 2 + ((p.z - (hc.z + 0.026)) / 0.008) ** 2))
            col = mix_rgb(col, (skin_rgb[0] * 0.78, skin_rgb[1] * 0.70, skin_rgb[2] * 0.65), lid * 0.25)
        return col

    head_vcol_mat = r.mat("Doubao_FaceMat", skin_hex, roughness=0.50, coat=0.06, paint=True)
    r.build_voxel_part(
        "Doubao_HeadNeck",
        vol_head,
        head_vcol_mat,
        bind=lambda p: {"Head": smoothstep(1.40, 1.50, p.z), "Chest": 1.0 - smoothstep(1.40, 1.50, p.z)},
        voxel_size=0.0055,
        smooth_iters=10,
        decimate_ratio=0.45,
        paint_fn=paint_doubao_face,
    )

    # 2. Large Glossy Expressive Eyes + Winged Upper Eyelashes + Brows + Coral Smile Lips!
    for sgn in (-1.0, 1.0):
        ex = sgn * 0.052
        ez = hc.z - 0.003
        ey = -0.156
        # Glossy textured eyeball (front-facing radial iris UV!)
        r.ellipsoid(
            f"Doubao_Eye_{'L' if sgn > 0 else 'R'}",
            (ex, ey, ez),
            (0.031, 0.024, 0.030),
            iris_mat,
            "Head",
            segments=28,
            rings=18,
            uv_spherical=True,
        )
        # Sculpted curved winged upper eyeliner & eyelashes!
        r.sweep(
            f"Doubao_UpperLash_{'L' if sgn > 0 else 'R'}",
            [
                (ex - sgn * 0.028, ey - 0.015, ez + 0.006),
                (ex - sgn * 0.012, ey - 0.022, ez + 0.022),
                (ex + sgn * 0.014, ey - 0.021, ez + 0.022),
                (ex + sgn * 0.032, ey - 0.011, ez + 0.011),
                (ex + sgn * 0.042, ey - 0.004, ez + 0.016),  # Winged lash flick!
            ],
            [0.0028, 0.0048, 0.0052, 0.0044, 0.0018],
            lash_mat,
            "Head",
            segments=10,
        )
        # Delicate soft lower-eyelid liner
        r.sweep(
            f"Doubao_LowLid_{'L' if sgn > 0 else 'R'}",
            [(ex - sgn * 0.018, ey - 0.018, ez - 0.022), (ex, ey - 0.021, ez - 0.025), (ex + sgn * 0.020, ey - 0.016, ez - 0.020)],
            0.0018,
            brow_mat,
            "Head",
            segments=8,
        )
        # Soft arched dark-brown eyebrow
        r.sweep(
            f"Doubao_Brow_{'L' if sgn > 0 else 'R'}",
            [
                (ex - sgn * 0.027, ey - 0.014, ez + 0.044),
                (ex + sgn * 0.002, ey - 0.018, ez + 0.050),
                (ex + sgn * 0.030, ey - 0.008, ez + 0.041),
            ],
            [0.0042, 0.0052, 0.0032],
            brow_mat,
            "Head",
            segments=10,
        )

    # Smooth coral-peach smiling lips (upper bow + fuller lower lip!)
    r.sweep(
        "Doubao_UpperLip",
        [(-0.028, -0.165, hc.z - 0.075), (-0.010, -0.175, hc.z - 0.073), (0.0, -0.176, hc.z - 0.075), (0.010, -0.175, hc.z - 0.073), (0.028, -0.165, hc.z - 0.075)],
        [0.0022, 0.0052, 0.0046, 0.0052, 0.0022],
        lip_mat,
        "Head",
        segments=10,
    )
    r.sweep(
        "Doubao_LowerLip",
        [(-0.024, -0.166, hc.z - 0.078), (0.0, -0.176, hc.z - 0.085), (0.024, -0.166, hc.z - 0.078)],
        [0.0024, 0.0068, 0.0024],
        lip_mat,
        "Head",
        segments=10,
    )

    # 3. Silky Smooth Asymmetric Chin-Length Dark-Brown Bob (smooth domed crown, exposing left ear!)
    vol_hair = VoxelVolume()
    vol_hair.loft(
        [
            (1.495, 0.160, 0.146, -0.022),
            (1.565, 0.166, 0.158, -0.024),
            (1.650, 0.168, 0.164, -0.030),
            (1.735, 0.160, 0.160, -0.035),
            (1.792, 0.130, 0.132, -0.038),
            (1.825, 0.078, 0.082, -0.038),
        ],
        segs=44,
        subdivisions=4,
        shape=lambda a, p: (
            p[0],
            p[1] + 0.130 * smoothstep(0.25, -0.85, math.sin(a)) * smoothstep(1.80, 1.69, p[2])
            if (math.sin(a) < -0.10 and -0.118 < p[0] < 0.152 and p[2] < 1.785)
            else p[1],
            p[2],
        ),
    )
    # Thick sleek right-side (viewer left, -X) sweeping curtain curving gracefully across temple to chin bob!
    for off_x, off_y, rad_top, rad_bot in (
        (-0.088, -0.128, 0.042, 0.034),
        (-0.126, -0.098, 0.044, 0.036),
        (-0.146, -0.055, 0.044, 0.038),
    ):
        vol_hair.tube(
            [
                (0.015, -0.070, 1.812),
                (off_x * 0.65, off_y - 0.012, 1.772),
                (off_x * 1.00, off_y, 1.685),
                (off_x * 1.04, off_y + 0.008, 1.585),
                (off_x * 0.98, off_y + 0.018, 1.505),
            ],
            [0.028, rad_top, rad_top * 0.96, rad_bot, rad_bot * 0.85],
            segs=18,
        )
    # Left-side (viewer right, +X) sleek sweep tucked cleanly BEHIND her cute exposed left ear!
    for off_x, off_y, rad_top, rad_bot in (
        (0.112, -0.052, 0.036, 0.030),
        (0.140, 0.005, 0.040, 0.034),
        (0.128, 0.045, 0.042, 0.036),
    ):
        vol_hair.tube(
            [
                (0.022, -0.065, 1.812),
                (off_x * 0.70, off_y - 0.012, 1.768),
                (off_x * 0.96, off_y + 0.030, 1.675),
                (off_x * 0.96, off_y + 0.032, 1.580),
                (off_x * 0.90, off_y + 0.030, 1.505),
            ],
            [0.026, rad_top, rad_top * 0.90, rad_bot, rad_bot * 0.82],
            segs=18,
        )

    r.build_voxel_part(
        "Doubao_BobHair",
        vol_hair,
        hair_mat,
        "Head",
        voxel_size=0.0062,
        smooth_iters=22,
        decimate_ratio=0.76,
        clip_z_min=1.502,
        solidify=0.006,
    )

    # 4. Seamless Feminine Charcoal-Black Knit Cardigan draping cleanly OVER pants waist!
    vol_card = VoxelVolume()
    vol_card.loft(
        [
            (0.80, 0.215, 0.148, -0.044),
            (0.96, 0.168, 0.118, -0.044),
            (1.12, 0.164, 0.120, -0.046),
            (1.26, 0.178, 0.128, -0.050),
            (1.36, 0.176, 0.112, -0.044),
            (1.41, 0.118, 0.090, -0.042),
        ],
        segs=36,
        subdivisions=3,
    )
    vol_card.add_arms(r.anc, r_sh=0.072, r_el=0.060, r_wr=0.048, inset_x=0.105, z_drop=0.010, end_t=0.94)
    r.build_voxel_part(
        "Doubao_Cardigan",
        vol_card,
        cardigan_mat,
        voxel_size=0.011,
        smooth_iters=10,
        decimate_ratio=0.50,
        clip_z_min=0.83,
        solidify=0.007,
        uv_fn=lambda p: (p.x * 2.4 + 0.5, p.z * 2.4),
    )

    # Crisp ribbed crew-neck trim, center button placket & glossy silver pearl buttons (matching reference-09!)
    r.loft(
        "Doubao_NeckRib",
        [(1.385, 0.086, 0.082, -0.046), (1.415, 0.076, 0.074, -0.045)],
        rib_mat,
        "Chest",
        segments=28,
        subdivisions=2,
    )
    for bz in (1.362, 1.265, 1.165, 1.065, 0.965):
        by = -0.158 - 0.018 * math.exp(-((bz - 1.25) / 0.12) ** 2)
        r.ellipsoid(f"Doubao_Btn_{bz:.2f}", (0.0, by, bz), (0.011, 0.006, 0.011), button_mat, r.organic_weights, segments=14, rings=10)
    # Neat ribbed sleeve cuffs
    for side in ("L", "R"):
        p_el = r.anc[f"LowerArm.{side}"]
        p_ha = r.anc[f"Hand.{side}"]
        r.sweep(f"Doubao_Cuff_{side}", [p_el.lerp(p_ha, 0.84), p_el.lerp(p_ha, 0.96)], 0.052, rib_mat, f"LowerArm.{side}", segments=16)

    # 5. Seamless Slim Dark Charcoal Trousers tucked cleanly inside cardigan hem!
    vol_pants = VoxelVolume()
    vol_pants.add_legs(r.anc, r_hip=0.078, r_knee=0.066, r_ank=0.054, top_z=0.87, bot_z=0.072, pelvis_rx=0.142, pelvis_ry=0.106)
    r.build_voxel_part("Doubao_Pants", vol_pants, pants_mat, voxel_size=0.011, smooth_iters=11, decimate_ratio=0.50)

    # 6. Clean Shoes & Delicate Hands
    r.shoe_pair("Doubao_Shoes", shoe_mat, sole_mat=sole_mat, width=0.060, length_front=0.132, length_back=0.068, height=0.078)
    r.hands(skin_mat, scale=0.88)
