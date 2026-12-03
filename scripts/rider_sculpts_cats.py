"""Seamless voxel-sculpted meme cat riders:
  - 02 震惊橘猫 (Shocked Orange Cat: reference-02.png, plus char_jacket/char_pants/char_boots slots for Ele.me AI)
  - 07 外星猫 (Glorp Cat: reference-07.png — matte avocado-lime green, low ears, fused antennae, squinting glossy eyes)
  - 08 牛仔猫 (Sad Cowboy Cat: reference-08.png — fluffy grey-white crying kitten, glistening watery eyes, cream cowboy hat)
"""

from __future__ import annotations

import math

from mathutils import Vector

from rebuild_riders import VoxelVolume, clamp01, hex_rgb_lin, make_iris_texture_mat, mix_rgb, smoothstep


# ---------------------------------------------------------------------------
# 02 震惊橘猫 — Shocked Orange Tabby Cat (reference-02.png + Ele.me AI slots)
# ---------------------------------------------------------------------------
def build_shock_cat(r):
    r.shoulder_rx = 0.195
    r.arm_r = 0.078
    r.hip_z = 0.85

    ginger_base = hex_rgb_lin(0xE29242)
    ginger_dark = hex_rgb_lin(0xA8571C)
    ginger_light = hex_rgb_lin(0xF4BD78)
    muzzle_white = hex_rgb_lin(0xF6EFE4)
    ear_pink = hex_rgb_lin(0xD88B86)

    head_mat = r.mat("ShockCat_HeadMat", 0xE29242, roughness=0.72, coat=0.04, paint=True)
    # Exact Ele.me AI recolor material slots (orange tabby defaults for player mode!)
    jacket_mat = r.mat("char_jacket", 0xDF8E3E, roughness=0.72)
    pants_mat = r.mat("char_pants", 0xC97A30, roughness=0.74)
    boots_mat = r.mat("char_boots", 0xF2DEC0, roughness=0.68)
    hand_mat = r.mat("ShockCat_Paw", 0xE8A65E, roughness=0.68)

    eye_mat = make_iris_texture_mat("ShockCat_Eye", iris_hex=0xB87320, outer_hex=0x2B1607, pupil_r=0.30, iris_r=0.47, glossy=True)
    nose_mat = r.mat("ShockCat_Nose", 0xD26E6C, roughness=0.42, coat=0.22)
    mouth_dark = r.mat("ShockCat_MouthDark", 0x260E0D, roughness=0.58)
    tongue_mat = r.mat("ShockCat_Tongue", 0xD46B72, roughness=0.38, coat=0.20)
    fang_mat = r.mat("ShockCat_Fang", 0xF7F5F0, roughness=0.22, coat=0.40)
    whisker_mat = r.mat("ShockCat_Whisker", 0xF4F0E8, roughness=0.55)

    # 1. Seamless Sculpted Fluffy Orange Tabby Cat Head + Tall Pointed Ears + Neck!
    hc = Vector((0.0, -0.046, 1.635))
    vol_head = VoxelVolume()
    # Full fluffy round kitten head with wider cheeks
    vol_head.sphere(
        hc,
        (0.162, 0.148, 0.146),
        segs=36,
        rings=24,
        deform=lambda p: (
            p.x * (1.0 + 0.10 * math.exp(-((p.z - (hc.z - 0.032)) / 0.055) ** 2)),
            p.y,
            p.z,
        ),
    )
    # Soft sculpted muzzle puffs framing the open O-mouth
    for sgn in (-1.0, 1.0):
        vol_head.sphere((sgn * 0.038, -0.178, hc.z - 0.036), (0.046, 0.038, 0.034), segs=18, rings=12)
    # Lower jaw & chin framing the shocked O-mouth
    vol_head.sphere((0.0, -0.155, hc.z - 0.105), (0.052, 0.044, 0.034), segs=18, rings=12)
    # Tall triangular fluffy cat ears fused organically into crown!
    for sgn in (-1.0, 1.0):
        vol_head.tube(
            [
                (sgn * 0.095, -0.042, hc.z + 0.095),
                (sgn * 0.122, -0.044, hc.z + 0.165),
                (sgn * 0.140, -0.046, hc.z + 0.228),
            ],
            [0.056, 0.040, 0.015],
            segs=16,
        )
    # Smooth neck connecting cleanly into body
    vol_head.loft([(1.40, 0.088, 0.084, -0.046), (1.55, 0.095, 0.092, -0.046)], segs=24, subdivisions=2)

    def paint_tabby(p: Vector, n: Vector):
        # Warm ginger tabby fur with forehead 'M' stripes, cheek stripes, white muzzle & pink inner ears!
        lx, ly, lz = p.x, p.y - hc.y, p.z - hc.z
        col = mix_rgb(ginger_base, ginger_light, smoothstep(-0.08, 0.12, lz) * 0.35)
        # Tabby M-mark & crown stripes
        if lz > 0.02 and ly < 0.05:
            st = math.sin(lx * 62.0 + 1.5 * math.sin(lz * 22.0))
            stripe_m = smoothstep(0.35, 0.85, st) * smoothstep(0.02, 0.07, lz) * (1.0 - smoothstep(0.11, 0.15, abs(lx)))
            col = mix_rgb(col, ginger_dark, clamp01(stripe_m * 0.72))
        # Cheek tabby stripes
        if abs(lx) > 0.08 and -0.05 < lz < 0.03 and ly < -0.02:
            cst = smoothstep(0.3, 0.85, math.sin(lz * 95.0))
            col = mix_rgb(col, ginger_dark, clamp01(cst * 0.55))
        # Soft creamy white muzzle & lower chin (signature reference-02 contrast!)
        if ly < -0.08:
            muz = math.exp(-0.5 * ((lx / 0.072) ** 2 + ((lz + 0.055) / 0.055) ** 2))
            col = mix_rgb(col, muzzle_white, clamp01(muz * 0.92))
        # Warm pink inner ear concavity
        if lz > 0.115 and abs(lx) > 0.082 and ly < -0.005:
            in_ear = smoothstep(0.115, 0.145, lz) * (1.0 - smoothstep(0.20, 0.23, lz)) * smoothstep(0.0, -0.035, ly)
            col = mix_rgb(col, ear_pink, clamp01(in_ear * 0.78))
        return col

    r.build_voxel_part(
        "ShockCat_Head",
        vol_head,
        head_mat,
        bind=lambda p: {"Head": smoothstep(1.42, 1.52, p.z), "Chest": 1.0 - smoothstep(1.42, 1.52, p.z)},
        voxel_size=0.0068,
        smooth_iters=10,
        decimate_ratio=0.50,
        paint_fn=paint_tabby,
    )

    # 2. HUGE Startled Golden-Amber Eyes + Pink Nose + Open O-Mouth with Tiny Fangs & Whiskers!
    for sgn in (-1.0, 1.0):
        ex = sgn * 0.058
        ez = hc.z + 0.012
        ey = -0.174
        r.ellipsoid(
            f"ShockCat_Eye_{'L' if sgn > 0 else 'R'}",
            (ex, ey, ez),
            (0.038, 0.028, 0.039),
            eye_mat,
            "Head",
            segments=28,
            rings=18,
            uv_spherical=True,
        )
        # Delicate white whiskers fanning out cleanly
        for wi, (dz_w, dy_w) in enumerate(((-0.026, -0.004), (-0.038, 0.0), (-0.050, 0.005))):
            r.sweep(
                f"ShockCat_Whisker_{'L' if sgn > 0 else 'R'}_{wi}",
                [(sgn * 0.052, -0.195, hc.z + dz_w), (sgn * 0.145, -0.175 + dy_w, hc.z + dz_w - 0.006), (sgn * 0.205, -0.135 + dy_w, hc.z + dz_w - 0.018)],
                [0.0022, 0.0014, 0.0007],
                whisker_mat,
                "Head",
                segments=6,
            )

    # Cute triangular pink cat nose
    r.ellipsoid("ShockCat_Nose", (0.0, -0.205, hc.z - 0.022), (0.022, 0.014, 0.016), nose_mat, "Head", segments=18, rings=12)

    # Iconic shocked wide-open O-shaped dark mouth + pink tongue + tiny cat fangs!
    r.ellipsoid("ShockCat_OMouth", (0.0, -0.192, hc.z - 0.072), (0.036, 0.022, 0.044), mouth_dark, "Head", segments=24, rings=14)
    r.ellipsoid("ShockCat_Tongue", (0.0, -0.202, hc.z - 0.095), (0.022, 0.012, 0.015), tongue_mat, "Head", segments=16, rings=10)
    for sgn in (-1.0, 1.0):
        r.ellipsoid(f"ShockCat_Fang_{'L' if sgn > 0 else 'R'}", (sgn * 0.018, -0.206, hc.z - 0.044), (0.0045, 0.0045, 0.010), fang_mat, "Head", segments=10, rings=8)

    # 3. Seamless Cat Body with EXACT Ele.me Recolor Slots (`char_jacket`, `char_pants`, `char_boots`)!
    vol_jkt = VoxelVolume()
    vol_jkt.loft(
        [
            (0.84, 0.195, 0.148, -0.046),
            (1.06, 0.188, 0.142, -0.045),
            (1.26, 0.198, 0.145, -0.045),
            (1.38, 0.182, 0.130, -0.044),
            (1.44, 0.110, 0.096, -0.044),
        ],
        segs=36,
        subdivisions=3,
    )
    vol_jkt.add_arms(r.anc, r_sh=0.084, r_el=0.070, r_wr=0.056, inset_x=0.11, z_drop=0.012, end_t=0.96)
    r.build_voxel_part("ShockCat_Torso", vol_jkt, jacket_mat, voxel_size=0.012, smooth_iters=11, decimate_ratio=0.50, clip_z_min=0.855, solidify=0.008)

    vol_pants = VoxelVolume()
    vol_pants.add_legs(r.anc, r_hip=0.090, r_knee=0.075, r_ank=0.062, top_z=0.92, bot_z=0.075, pelvis_rx=0.172, pelvis_ry=0.128)
    # Cute cat tail curving cleanly from back of hips
    vol_pants.tube([(0.0, 0.095, 0.86), (0.0, 0.215, 0.94), (0.02, 0.295, 1.12), (0.04, 0.280, 1.28)], [0.036, 0.034, 0.032, 0.028], segs=14)
    r.build_voxel_part("ShockCat_Legs", vol_pants, pants_mat, voxel_size=0.012, smooth_iters=11, decimate_ratio=0.50)

    r.shoe_pair("ShockCat_Paws", boots_mat, width=0.068, length_front=0.132, length_back=0.072, height=0.084)
    r.hands(hand_mat, scale=0.92)


# ---------------------------------------------------------------------------
# 07 外星猫 — Matte Avocado-Lime Green Glorp Cat (reference-07.png)
# ---------------------------------------------------------------------------
def build_alien_cat(r):
    r.shoulder_rx = 0.195
    r.arm_r = 0.078
    r.hip_z = 0.84
    r.whole_head_blend = True

    green_base = hex_rgb_lin(0x88B65E)
    green_light = hex_rgb_lin(0xA4CF74)
    green_dark = hex_rgb_lin(0x527636)
    muzzle_green = hex_rgb_lin(0x638942)

    body_mat = r.mat("Glorp_BodyMat", 0x88B65E, roughness=0.72, coat=0.04, paint=True)
    eye_mat = make_iris_texture_mat("Glorp_Eye", iris_hex=0x0D140A, outer_hex=0x050804, pupil_r=0.45, iris_r=0.55, glossy=True)
    hand_mat = r.mat("Glorp_Paw", 0x85B25B, roughness=0.70)

    # 1. ONE completely seamless matte green Glorp Cat (fused crown antennae, low ears, sleek chubby body!)
    hc = Vector((0.0, -0.046, 1.655))
    vol = VoxelVolume()
    # Wide soft flat-topped chubby Glorp head (matching reference-07.png silhouette!)
    vol.sphere(
        hc,
        (0.175, 0.155, 0.145),
        segs=36,
        rings=24,
        deform=lambda p: (
            p.x * (1.0 + 0.08 * smoothstep(hc.z + 0.06, hc.z - 0.08, p.z)),
            p.y
            # Subtle soft cat muzzle bump (NOT giant walrus cheek spheres!)
            - 0.024 * math.exp(-0.5 * ((p.x / 0.055) ** 2 + ((p.z - (hc.z - 0.042)) / 0.038) ** 2)) * smoothstep(-0.10, -0.18, p.y),
            p.z - 0.015 * smoothstep(hc.z + 0.08, hc.z + 0.145, p.z),
        ),
    )
    # Small low rounded side ears fused cleanly into sides of Glorp head!
    for sgn in (-1.0, 1.0):
        vol.sphere((sgn * 0.178, -0.042, hc.z + 0.052), (0.040, 0.028, 0.034), rot=(0.0, sgn * 0.25, 0.0), segs=16, rings=12)
    # Twin iconic tapered green antennae seamlessly flaring out of crown with round bulbous tips!
    for sgn in (-1.0, 1.0):
        vol.tube(
            [
                (sgn * 0.064, -0.044, hc.z + 0.108),
                (sgn * 0.068, -0.044, hc.z + 0.195),
                (sgn * 0.072, -0.044, hc.z + 0.285),
            ],
            [0.028, 0.017, 0.013],
            segs=14,
            cap_spheres=False,
        )
        vol.sphere((sgn * 0.072, -0.044, hc.z + 0.298), (0.027, 0.027, 0.027), segs=16, rings=12)

    # Seamless torso + arms + pelvis + legs (ZERO hip ledges!)
    vol.loft(
        [
            (0.84, 0.190, 0.148, -0.046),
            (1.06, 0.186, 0.146, -0.046),
            (1.30, 0.194, 0.148, -0.046),
            (1.48, 0.156, 0.132, -0.046),
            (1.56, 0.150, 0.130, -0.046),
        ],
        segs=36,
        subdivisions=3,
    )
    vol.add_arms(r.anc, r_sh=0.082, r_el=0.068, r_wr=0.054, inset_x=0.11, z_drop=0.012, end_t=0.98)
    vol.add_legs(r.anc, r_hip=0.090, r_knee=0.074, r_ank=0.060, top_z=0.92, bot_z=0.072, pelvis_rx=0.172, pelvis_ry=0.130)
    # Cute green alien cat feet & subtle tail
    for side in ("L", "R"):
        ft = r.anc[f"Foot.{side}"]
        vol.sphere((ft.x, ft.y - 0.045, 0.042), (0.068, 0.115, 0.038), segs=18, rings=12)
    vol.tube([(0.0, 0.095, 0.86), (0.0, 0.205, 0.94), (0.0, 0.275, 1.12)], [0.032, 0.030, 0.026], segs=14)

    def paint_glorp(p: Vector, n: Vector):
        # Soft mottled pastel avocado-lime cat-fur shading matching reference-07.png!
        dapple = 0.5 + 0.3 * math.sin(p.x * 38.0 + p.z * 26.0) * math.cos(p.y * 34.0 - p.z * 19.0)
        col = mix_rgb(green_base, green_light, clamp01(smoothstep(1.45, 1.88, p.z) * 0.45 + dapple * 0.22))
        if p.y < -0.11 and p.z > 1.50:
            # Subtle darker olive cat muzzle & nose shadow (iconic Glorp facial contrast!)
            muz = math.exp(-0.5 * ((p.x / 0.056) ** 2 + ((p.z - (hc.z - 0.048)) / 0.040) ** 2))
            nose = math.exp(-0.5 * ((p.x / 0.022) ** 2 + ((p.z - (hc.z - 0.024)) / 0.016) ** 2))
            eye_s = math.exp(-0.5 * (((abs(p.x) - 0.064) / 0.036) ** 2 + ((p.z - (hc.z + 0.014)) / 0.020) ** 2))
            col = mix_rgb(col, muzzle_green, clamp01(muz * 0.65 + eye_s * 0.35))
            col = mix_rgb(col, green_dark, clamp01(nose * 0.65))
        return col

    r.build_voxel_part("Glorp_Body", vol, body_mat, voxel_size=0.010, smooth_iters=13, decimate_ratio=0.55, paint_fn=paint_glorp)

    # 2. Iconic Glorp Half-Lidded Glossy Dark Squinting Almond Eyes!
    for sgn in (-1.0, 1.0):
        r.ellipsoid(
            f"Glorp_Eye_{'L' if sgn > 0 else 'R'}",
            (sgn * 0.066, -0.194, hc.z + 0.014),
            (0.034, 0.016, 0.017),
            eye_mat,
            "Head",
            rotation=(0.0, -sgn * 0.14, sgn * 0.12),
            segments=24,
            rings=14,
            uv_spherical=True,
        )

    r.hands(hand_mat, scale=0.92)


# ---------------------------------------------------------------------------
# 08 牛仔猫 — Sad Cowboy Cat (reference-08.png)
# ---------------------------------------------------------------------------
def build_cowboy_cat(r):
    r.shoulder_rx = 0.195
    r.arm_r = 0.078
    r.hip_z = 0.84
    r.whole_head_blend = True

    grey_fur = hex_rgb_lin(0x88909A)
    dark_grey = hex_rgb_lin(0x5A616A)
    white_fur = hex_rgb_lin(0xEFF1F4)
    ear_pink = hex_rgb_lin(0xDFA2A4)

    body_mat = r.mat("CowboyCat_BodyMat", 0x98A0AA, roughness=0.76, coat=0.04, paint=True)
    # Glossy watery crying puppy-dog eyes with huge catchlights!
    eye_mat = make_iris_texture_mat("CowboyCat_Eye", iris_hex=0x161E38, outer_hex=0x070912, pupil_r=0.38, iris_r=0.52, glossy=True)
    tear_mat = r.mat("CowboyCat_Tear", 0xE8F6FF, roughness=0.05, coat=0.98)
    nose_mat = r.mat("CowboyCat_Nose", 0xDA8588, roughness=0.40, coat=0.25)
    mouth_mat = r.mat("CowboyCat_Mouth", 0x9B6266, roughness=0.55)
    whisker_mat = r.mat("CowboyCat_Whisker", 0xF4F5F7, roughness=0.50)
    # Large cream/off-white felt cowboy hat matching reference-08.png!
    hat_mat = r.mat("CowboyCat_Hat", 0xE8E1D2, roughness=0.72)
    hat_band_mat = r.mat("CowboyCat_HatBand", 0x5A493A, roughness=0.62)
    hand_mat = r.mat("CowboyCat_Paw", 0xECEEF2, roughness=0.72)

    # 1. Seamless Fluffy Grey-and-White Kitten Body + Head + Ears + Tail (ZERO square hip shelves!)
    hc = Vector((0.0, -0.046, 1.665))
    vol = VoxelVolume()
    # Soft fluffy kitten head with subtle cheek fur flare (NOT two huge white balls!)
    vol.sphere(
        hc,
        (0.160, 0.148, 0.142),
        segs=36,
        rings=24,
        deform=lambda p: (
            p.x * (1.0 + 0.12 * math.exp(-((p.z - (hc.z - 0.036)) / 0.052) ** 2)),
            p.y - 0.018 * math.exp(-0.5 * ((p.x / 0.048) ** 2 + ((p.z - (hc.z - 0.035)) / 0.034) ** 2)) * smoothstep(-0.10, -0.18, p.y),
            p.z,
        ),
    )
    # Cute cat ears tucked neatly against hat crown
    for sgn in (-1.0, 1.0):
        vol.tube(
            [(sgn * 0.095, -0.042, hc.z + 0.088), (sgn * 0.118, -0.044, hc.z + 0.155), (sgn * 0.130, -0.046, hc.z + 0.205)],
            [0.050, 0.035, 0.014],
            segs=16,
        )
    # Fluffy chest ruff & seamless torso + arms + legs
    vol.loft(
        [
            (0.84, 0.194, 0.150, -0.046),
            (1.06, 0.190, 0.148, -0.046),
            (1.30, 0.202, 0.156, -0.048),
            (1.48, 0.152, 0.132, -0.048),
            (1.56, 0.135, 0.122, -0.046),
        ],
        segs=36,
        subdivisions=3,
    )
    vol.add_arms(r.anc, r_sh=0.082, r_el=0.068, r_wr=0.054, inset_x=0.11, z_drop=0.012, end_t=0.98)
    vol.add_legs(r.anc, r_hip=0.090, r_knee=0.074, r_ank=0.060, top_z=0.92, bot_z=0.072, pelvis_rx=0.172, pelvis_ry=0.130)
    for side in ("L", "R"):
        ft = r.anc[f"Foot.{side}"]
        vol.sphere((ft.x, ft.y - 0.045, 0.042), (0.068, 0.115, 0.038), segs=18, rings=12)
    vol.tube([(0.0, 0.095, 0.86), (0.0, 0.215, 0.94), (0.0, 0.285, 1.14)], [0.036, 0.036, 0.030], segs=14)

    def paint_cowboy_cat(p: Vector, n: Vector):
        # Soft grey tabby top/sides blending organically into fluffy white face/muzzle/chest/paws!
        col = grey_fur
        # Subtle darker grey tabby forehead streaks
        if p.z > hc.z + 0.02 and p.y < 0.02:
            st = smoothstep(0.35, 0.85, math.sin(p.x * 58.0))
            col = mix_rgb(col, dark_grey, st * 0.45)
        # Fluffy white lower face, muzzle, chin & chest bib (signature reference-08 contrast!)
        if p.y < -0.06:
            face_w = math.exp(-0.5 * ((p.x / 0.088) ** 2 + ((p.z - (hc.z - 0.045)) / 0.075) ** 2))
            chest_w = (1.0 - smoothstep(0.75, 1.0, math.hypot(p.x / 0.16, (p.z - 1.16) / 0.34))) * smoothstep(-0.08, -0.16, p.y)
            col = mix_rgb(col, white_fur, clamp01(max(face_w * 0.95, chest_w * 0.90)))
        # White paws & lower feet
        paw_m = max(smoothstep(0.42, 0.50, abs(p.x)) * smoothstep(1.15, 1.30, p.z), 1.0 - smoothstep(0.08, 0.18, p.z))
        col = mix_rgb(col, white_fur, clamp01(paw_m * 0.90))
        # Soft pink inner ear
        if p.z > hc.z + 0.11 and abs(p.x) > 0.085 and p.y < -0.02:
            col = mix_rgb(col, ear_pink, 0.55)
        return col

    r.build_voxel_part("CowboyCat_Body", vol, body_mat, voxel_size=0.010, smooth_iters=13, decimate_ratio=0.55, paint_fn=paint_cowboy_cat)

    # 2. Iconic Watery Sad Crying Eyes + Glistening Tears + Pink Nose + Sad Mouth + Whiskers!
    for sgn in (-1.0, 1.0):
        ex = sgn * 0.056
        ez = hc.z + 0.008
        ey = -0.178
        # Big sad pleading watery eyes slightly tilted downward at outer corners!
        r.ellipsoid(
            f"CowboyCat_Eye_{'L' if sgn > 0 else 'R'}",
            (ex, ey, ez),
            (0.036, 0.026, 0.036),
            eye_mat,
            "Head",
            rotation=(0.0, sgn * 0.12, 0.0),
            segments=28,
            rings=18,
            uv_spherical=True,
        )
        # Glistening glossy watery tear rim & teardrop on lower eyelid!
        r.sweep(
            f"CowboyCat_TearRim_{'L' if sgn > 0 else 'R'}",
            [(ex - sgn * 0.024, ey - 0.015, ez - 0.022), (ex, ey - 0.022, ez - 0.028), (ex + sgn * 0.026, ey - 0.014, ez - 0.022)],
            [0.004, 0.0065, 0.004],
            tear_mat,
            "Head",
            segments=10,
        )
        r.ellipsoid(f"CowboyCat_TearDrop_{'L' if sgn > 0 else 'R'}", (ex - sgn * 0.010, ey - 0.016, ez - 0.044), (0.008, 0.007, 0.014), tear_mat, "Head", segments=12, rings=8)
        # Delicate white whiskers
        for wi, dz_w in enumerate((-0.028, -0.040, -0.052)):
            r.sweep(
                f"CowboyCat_Whisker_{'L' if sgn > 0 else 'R'}_{wi}",
                [(sgn * 0.048, -0.196, hc.z + dz_w), (sgn * 0.145, -0.176, hc.z + dz_w - 0.008), (sgn * 0.215, -0.130, hc.z + dz_w - 0.022)],
                [0.002, 0.0013, 0.0007],
                whisker_mat,
                "Head",
                segments=6,
            )

    r.ellipsoid("CowboyCat_Nose", (0.0, -0.205, hc.z - 0.028), (0.020, 0.014, 0.015), nose_mat, "Head", segments=18, rings=12)
    r.sweep("CowboyCat_SadMouth", [(-0.026, -0.194, hc.z - 0.068), (0.0, -0.202, hc.z - 0.058), (0.026, -0.194, hc.z - 0.068)], 0.0042, mouth_mat, "Head", segments=10)

    # 3. Large Cream/Off-White Felt Cowboy Hat with Pinched Cattleman Crown & Sweeping Upturned Side Brims!
    r.loft(
        "CowboyCat_HatBrim",
        [
            (hc.z + 0.088, 0.305, 0.295, -0.056),
            (hc.z + 0.104, 0.308, 0.298, -0.056),
        ],
        hat_mat,
        "Head",
        segments=44,
        subdivisions=2,
        shape=lambda a, p: (
            p[0],
            p[1],
            # Classic cowboy hat curl: side brims curl UP dramatically, front & back dip gently down!
            p[2] + 0.072 * (math.cos(a) ** 2) - 0.032 * (math.sin(a) ** 2),
        ),
    )
    r.loft(
        "CowboyCat_HatCrown",
        [
            (hc.z + 0.095, 0.168, 0.185, -0.052),
            (hc.z + 0.165, 0.156, 0.175, -0.050),
            (hc.z + 0.245, 0.128, 0.152, -0.048),
            (hc.z + 0.295, 0.092, 0.118, -0.046),
        ],
        hat_mat,
        "Head",
        segments=36,
        subdivisions=3,
        shape=lambda a, p: (
            p[0] * (1.0 - 0.16 * smoothstep(hc.z + 0.17, hc.z + 0.29, p[2]) * abs(math.cos(a))),
            p[1],
            p[2] - 0.026 * smoothstep(hc.z + 0.25, hc.z + 0.295, p[2]) * math.exp(-((p[0] / 0.052) ** 2)),
        ),
    )
    r.loft(
        "CowboyCat_HatBand",
        [(hc.z + 0.102, 0.171, 0.188, -0.052), (hc.z + 0.126, 0.166, 0.184, -0.052)],
        hat_band_mat,
        "Head",
        segments=36,
        subdivisions=2,
    )

    r.hands(hand_mat, scale=0.92)
