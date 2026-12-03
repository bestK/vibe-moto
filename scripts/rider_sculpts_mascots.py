"""Seamless voxel-sculpted mascot riders:
  - 00 企鹅 ("高雅人士视察": fedora hat, thick silver-rimmed rectangular shades, golden beak, black tie, curved umbrella)
  - 04 木头人 (Tung Tung Tung Sahur: carved wooden log face, protruding glossy eyes, thin wooden limbs, 5-toe bare feet, bat)
"""

from __future__ import annotations

import math

from mathutils import Vector

from rebuild_riders import VoxelVolume, clamp01, hex_rgb_lin, make_iris_texture_mat, mix_rgb, smoothstep


# ---------------------------------------------------------------------------
# 00 企鹅 — "高雅人士视察" Glossy Penguin (reference-00.png)
# ---------------------------------------------------------------------------
def build_penguin(r):
    r.shoulder_rx = 0.225
    r.arm_r = 0.072
    r.hip_z = 0.68
    r.whole_head_blend = True

    black_rgb = hex_rgb_lin(0x14171D)
    white_rgb = hex_rgb_lin(0xF2F4F8)
    grey_belly = hex_rgb_lin(0xDCE1EA)

    body_mat = r.mat("Penguin_BodyMat", 0x14171D, roughness=0.34, coat=0.38, paint=True)
    beak_mat = r.mat("Penguin_Beak", 0xE59E22, roughness=0.36, coat=0.28)
    foot_mat = r.mat("Penguin_Foot", 0xD68220, roughness=0.45, coat=0.18)
    hat_mat = r.mat("Penguin_Fedora", 0x1A1D24, roughness=0.46, coat=0.18)
    hat_band_mat = r.mat("Penguin_FedoraBand", 0x0E1014, roughness=0.30, coat=0.35)
    tie_mat = r.mat("Penguin_Tie", 0x12141A, roughness=0.30, coat=0.42)
    silver_mat = r.mat("Penguin_ShadeRim", 0xD8DEE8, roughness=0.14, metal=0.88, coat=0.35)
    lens_mat = r.mat("Penguin_ShadeLens", 0x0A0C10, roughness=0.06, metal=0.25, coat=0.95)
    flipper_hand_mat = r.mat("Penguin_Hand", 0x181B22, roughness=0.36, coat=0.32)

    # 1. Seamless glossy penguin body + tapered head + smooth flippers + short legs (ZERO hip ledges!)
    vol = VoxelVolume()
    vol.loft(
        [
            (0.42, 0.165, 0.145, -0.045),
            (0.58, 0.245, 0.215, -0.048),
            (0.84, 0.282, 0.242, -0.052),
            (1.12, 0.268, 0.228, -0.050),
            (1.34, 0.220, 0.190, -0.046),
            (1.47, 0.158, 0.150, -0.045),  # Smooth penguin neck taper
            (1.60, 0.158, 0.152, -0.046),
            (1.72, 0.142, 0.140, -0.046),
            (1.80, 0.088, 0.088, -0.046),
        ],
        segs=40,
        subdivisions=3,
    )
    # Sleek flattened penguin flippers seamlessly fused into body
    vol.add_arms(r.anc, r_sh=0.078, r_el=0.064, r_wr=0.048, flat_z=0.58, inset_x=0.14, z_drop=0.015, end_t=0.98)
    # Smooth short black legs emerging from underneath tapered lower penguin body
    for side in ("L", "R"):
        p_up = r.anc[f"UpperLeg.{side}"]
        p_kn = r.anc[f"LowerLeg.{side}"]
        p_ft = r.anc[f"Foot.{side}"]
        vol.tube(
            [Vector((p_up.x * 0.92, p_up.y, 0.62)), Vector((p_kn.x, p_kn.y, 0.42)), Vector((p_ft.x, p_ft.y, 0.075))],
            [0.082, 0.064, 0.052],
            segs=18,
        )

    def paint_penguin(p: Vector, n: Vector):
        # Crisp glossy white belly oval & face/chin mask matching reference-00.png!
        if p.y < -0.04:
            # Belly white oval (z = 0.48 .. 1.44)
            bx = p.x / 0.215
            bz = (p.z - 0.96) / 0.475
            belly_d = math.hypot(bx, bz)
            belly_m = 1.0 - smoothstep(0.88, 0.98, belly_d)
            # Face/chin white patch below sunglasses (z = 1.44 .. 1.66)
            fx = p.x / 0.132
            fz = (p.z - 1.56) / 0.125
            face_d = math.hypot(fx, fz)
            face_m = 1.0 - smoothstep(0.82, 0.96, face_d)
            # Soft chest-to-belly subtle white tone
            m = max(belly_m, face_m) * smoothstep(-0.04, -0.10, p.y)
            white_t = mix_rgb(grey_belly, white_rgb, smoothstep(-0.12, -0.24, p.y))
            return mix_rgb(black_rgb, white_t, clamp01(m))
        return black_rgb

    r.build_voxel_part(
        "Penguin_Body",
        vol,
        body_mat,
        voxel_size=0.011,
        smooth_iters=14,
        decimate_ratio=0.55,
        paint_fn=paint_penguin,
    )

    # 2. Golden-yellow sculpted penguin beak (wide smooth upper & lower bill!)
    r.ellipsoid(
        "Penguin_BeakUpper",
        (0.0, -0.218, 1.592),
        (0.106, 0.082, 0.036),
        beak_mat,
        "Head",
        segments=28,
        rings=16,
        deform=lambda p: (
            p[0] * (1.0 - 0.28 * smoothstep(-0.19, -0.29, p[1])),
            p[1],
            p[2] - 0.014 * smoothstep(-0.20, -0.29, p[1]) * (1.0 - 0.5 * (p[0] / 0.11) ** 2),
        ),
    )
    r.ellipsoid(
        "Penguin_BeakLower",
        (0.0, -0.205, 1.568),
        (0.086, 0.068, 0.020),
        beak_mat,
        "Head",
        segments=22,
        rings=12,
    )

    # 3. Bold Silver-Rimmed Squared-Rectangular Black Sunglasses (signature "高雅人士" shades!)
    sz_g = 1.662
    sy_g = -0.212
    for sgn in (-1.0, 1.0):
        gx = sgn * 0.062
        # Squared-off metallic silver frame (superellipse shape!)
        r.loft(
            f"Penguin_ShadeFrame_{'L' if sgn > 0 else 'R'}",
            [
                (sz_g - 0.044, 0.052, 0.014, sy_g, gx),
                (sz_g - 0.032, 0.056, 0.016, sy_g, gx),
                (sz_g + 0.032, 0.056, 0.016, sy_g, gx),
                (sz_g + 0.044, 0.050, 0.014, sy_g, gx),
            ],
            silver_mat,
            "Head",
            segments=24,
            subdivisions=2,
            shape=lambda a, p, gx=gx: (
                gx + math.copysign(abs(p[0] - gx) ** 0.85 * 0.056 ** 0.15, p[0] - gx),
                p[1],
                p[2],
            ),
        )
        # Glossy black lens inset cleanly inside silver frame
        r.loft(
            f"Penguin_ShadeLens_{'L' if sgn > 0 else 'R'}",
            [
                (sz_g - 0.036, 0.044, 0.011, sy_g - 0.008, gx),
                (sz_g + 0.036, 0.044, 0.011, sy_g - 0.008, gx),
            ],
            lens_mat,
            "Head",
            segments=20,
            subdivisions=2,
        )
        # Black side temple arm
        r.sweep(
            f"Penguin_ShadeArm_{'L' if sgn > 0 else 'R'}",
            [(gx + sgn * 0.054, sy_g + 0.005, sz_g + 0.010), (sgn * 0.155, -0.115, sz_g + 0.005), (sgn * 0.142, -0.025, sz_g - 0.005)],
            0.008,
            tie_mat,
            "Head",
            segments=10,
        )
    # Thick silver nose bridge
    r.sweep("Penguin_ShadeBridge", [(-0.022, sy_g - 0.004, sz_g + 0.012), (0.0, sy_g - 0.008, sz_g + 0.015), (0.022, sy_g - 0.004, sz_g + 0.012)], 0.009, silver_mat, "Head", segments=10)

    # 4. Tall Smooth Black Fedora Hat with Crown Pinches & Glossy Ribbon Band!
    r.loft(
        "Penguin_FedoraBrim",
        [
            (1.720, 0.215, 0.230, -0.055),
            (1.734, 0.218, 0.232, -0.055),
        ],
        hat_mat,
        "Head",
        segments=36,
        subdivisions=2,
        shape=lambda a, p: (p[0], p[1], p[2] - 0.012 * math.sin(a) + 0.008 * math.cos(2 * a)),
    )
    r.loft(
        "Penguin_FedoraCrown",
        [
            (1.728, 0.140, 0.152, -0.050),
            (1.768, 0.132, 0.146, -0.050),
            (1.855, 0.112, 0.128, -0.048),
            (1.908, 0.095, 0.112, -0.048),
        ],
        hat_mat,
        "Head",
        segments=32,
        subdivisions=3,
        shape=lambda a, p: (
            p[0] * (1.0 - 0.12 * smoothstep(1.79, 1.90, p[2]) * abs(math.cos(a))),
            p[1],
            p[2] - 0.016 * smoothstep(1.87, 1.91, p[2]) * math.exp(-((p[0] / 0.045) ** 2)),
        ),
    )
    r.loft(
        "Penguin_FedoraBand",
        [(1.732, 0.142, 0.154, -0.050), (1.765, 0.136, 0.149, -0.050)],
        hat_band_mat,
        "Head",
        segments=32,
        subdivisions=2,
    )

    # 5. Glossy Black Long Necktie hanging straight down his white chest!
    r.ellipsoid("Penguin_TieKnot", (0.0, -0.242, 1.385), (0.028, 0.022, 0.026), tie_mat, "Chest", segments=16, rings=10)
    r.loft(
        "Penguin_TieBlade",
        [
            (0.915, 0.008, 0.010, -0.296),
            (0.985, 0.044, 0.014, -0.294),
            (1.180, 0.032, 0.014, -0.280),
            (1.360, 0.018, 0.014, -0.248),
        ],
        tie_mat,
        r.organic_weights,
        segments=18,
        subdivisions=3,
    )

    # 6. Golden-Orange Webbed Penguin Feet & Flipper Hands
    for side in ("L", "R"):
        fx = r.anc[f"Foot.{side}"].x
        fy = r.anc[f"Foot.{side}"].y
        r.ellipsoid(
            f"Penguin_Foot_{side}",
            (fx, fy - 0.045, 0.036),
            (0.078, 0.122, 0.034),
            foot_mat,
            f"Foot.{side}",
            segments=22,
            rings=12,
        )
    r.hands(flipper_hand_mat, scale=0.86, flat_z=0.65)

    # 7. Display-only Classic Black Umbrella with Silver Shaft & Curved Brown J-Handle (studio showcase only!)
    canopy_mat = r.mat("Umbrella_Canopy", 0x1D2028, roughness=0.58)
    shaft_mat = r.mat("Umbrella_Shaft", 0xC8D0DC, roughness=0.18, metal=0.88)
    handle_mat = r.mat("Umbrella_Handle", 0x6D4624, roughness=0.38, coat=0.25)
    # Origin at hand grip so studio places handle directly into penguin's right flipper!
    r.sweep("Umbrella_Shaft", [(0.0, 0.0, -0.18), (0.0, 0.0, 1.18)], 0.011, shaft_mat, None, segments=10)
    r.sweep(
        "Umbrella_JHandle",
        [(0.0, 0.0, -0.10), (0.0, 0.0, -0.23), (-0.045, 0.0, -0.28), (-0.105, 0.0, -0.26), (-0.125, 0.0, -0.19)],
        0.018,
        handle_mat,
        None,
        segments=12,
    )
    r.loft(
        "Umbrella_Canopy",
        [
            (0.92, 0.72, 0.72, 0.0),
            (1.03, 0.56, 0.56, 0.0),
            (1.12, 0.30, 0.30, 0.0),
            (1.18, 0.04, 0.04, 0.0),
        ],
        canopy_mat,
        None,
        segments=32,
        subdivisions=3,
        caps=False,
        shape=lambda a, p: (p[0], p[1], p[2] + (0.025 * abs(math.sin(a * 4.0)) if p[2] < 0.96 else 0.0)),
    )


# ---------------------------------------------------------------------------
# 04 木头人 — Tung Tung Tung Sahur (reference-04.png)
# ---------------------------------------------------------------------------
def build_log(r):
    r.shoulder_rx = 0.142
    r.arm_r = 0.050
    r.hip_z = 0.70
    r.whole_head_blend = True

    wood_base = hex_rgb_lin(0xB87338)
    wood_dark = hex_rgb_lin(0x6E3B16)
    wood_light = hex_rgb_lin(0xD69452)
    lip_wood = hex_rgb_lin(0x8D4A22)

    wood_mat = r.mat("Log_WoodMat", 0xB87338, roughness=0.58, coat=0.08, paint=True)
    brow_mat = r.mat("Log_Brow", 0x351B0B, roughness=0.68)
    eye_mat = make_iris_texture_mat("Log_Eye", iris_hex=0x261208, outer_hex=0x0A0503, pupil_r=0.26, iris_r=0.45, glossy=True)
    hand_mat = r.mat("Log_HandMat", 0xBA783E, roughness=0.56, coat=0.08)

    # 1. Seamless Carved Wooden Log Trunk + Sculpted Facial Relief + Thin Wooden Arms!
    # Notice: legs emerge cleanly FROM UNDERNEATH z=0.72 (ZERO flat square hip shelves!)
    vol = VoxelVolume()
    # Tall smooth rounded-top & crisp-bottom wooden cylinder/plank (z = 0.70 .. 1.97)
    vol.loft(
        [
            (0.69, 0.142, 0.125, -0.042),
            (0.73, 0.156, 0.135, -0.042),
            (1.15, 0.154, 0.136, -0.042),
            (1.52, 0.158, 0.142, -0.044),
            (1.76, 0.164, 0.148, -0.046),
            (1.92, 0.156, 0.140, -0.046),
            (1.975, 0.105, 0.095, -0.046),
        ],
        segs=40,
        subdivisions=3,
    )
    # Sculpted-in organic wooden facial features directly fused into the upper log (reference-04.png!):
    # Brow ridge
    vol.sphere((0.0, -0.185, 1.835), (0.145, 0.042, 0.032), segs=22, rings=14)
    # Sculpted prominent wooden cheekbones flaring smoothly out of the log!
    for sgn in (-1.0, 1.0):
        vol.sphere((sgn * 0.115, -0.165, 1.665), (0.068, 0.056, 0.052), segs=20, rings=14)
        # Sculpted wooden eyelid sockets
        vol.sphere((sgn * 0.068, -0.182, 1.755), (0.064, 0.046, 0.062), segs=20, rings=14)
    # Prominent long sculpted wooden nose bridge & round tip
    vol.tube([(0.0, -0.195, 1.775), (0.0, -0.228, 1.692), (0.0, -0.236, 1.655)], [0.022, 0.026, 0.034], segs=16)
    # Sculpted knowing smiling wooden mouth & full chin below
    vol.tube(
        [(-0.088, -0.175, 1.615), (-0.042, -0.205, 1.592), (0.0, -0.212, 1.588), (0.042, -0.205, 1.592), (0.088, -0.175, 1.615)],
        [0.016, 0.024, 0.026, 0.024, 0.016],
        segs=14,
    )
    vol.sphere((0.0, -0.175, 1.545), (0.072, 0.046, 0.038), segs=18, rings=12)

    # Thin smooth wooden arms emerging organically from mid-upper sides of log
    vol.add_arms(r.anc, r_sh=0.048, r_el=0.040, r_wr=0.032, inset_x=0.115, z_drop=0.010, end_t=0.98)

    # Thin smooth wooden legs emerging cleanly from UNDERNEATH the bottom of the log (z <= 0.75!)
    for side in ("L", "R"):
        p_up = r.anc[f"UpperLeg.{side}"]
        p_kn = r.anc[f"LowerLeg.{side}"]
        p_ft = r.anc[f"Foot.{side}"]
        vol.tube(
            [
                Vector((p_up.x * 0.85, p_up.y, 0.76)),
                Vector((p_up.x * 0.90, p_up.y, 0.68)),
                p_kn,
                p_kn.lerp(p_ft, 0.52),
                Vector((p_ft.x, p_ft.y, 0.065)),
            ],
            [0.048, 0.046, 0.044, 0.038, 0.034],
            segs=16,
        )
        # Sculpted wooden knee bulge & bare foot arch
        vol.sphere((p_kn.x, p_kn.y - 0.018, p_kn.z), (0.042, 0.044, 0.044), segs=14, rings=10)
        vol.sphere((p_ft.x, p_ft.y - 0.062, 0.036), (0.062, 0.118, 0.034), segs=18, rings=12)
        # 5 distinct sculpted bare wooden toes per foot (iconic reference-04 detail!)
        for ti, (tx_off, ty_off, tr) in enumerate(((-0.042, -0.172, 0.016), (-0.020, -0.178, 0.014), (0.002, -0.174, 0.013), (0.022, -0.165, 0.012), (0.040, -0.152, 0.011))):
            sgn_f = 1.0 if side == "L" else -1.0
            vol.sphere((p_ft.x + sgn_f * tx_off, p_ft.y + ty_off, 0.024), (tr, tr * 1.45, tr * 0.95), segs=10, rings=8)

    def paint_wood(p: Vector, n: Vector):
        # Rich vertical teak/mahogany wood-grain streaks + carved face shading!
        grain = (
            0.50
            + 0.28 * math.sin(p.x * 78.0 + 1.8 * math.sin(p.z * 6.5) + p.y * 42.0)
            + 0.16 * math.sin(p.x * 165.0 - p.y * 95.0)
            + 0.08 * math.cos(p.z * 14.0)
        )
        col = mix_rgb(wood_dark, wood_light, clamp01(grain * 0.65 + 0.18))
        # Subtle warm sunlit highlight on crown top & cheekbones
        if p.z > 1.86:
            col = mix_rgb(col, wood_light, smoothstep(1.86, 1.96, p.z) * 0.45)
        # Subtle darker carved smile crease & nostrils
        if p.y < -0.15:
            smile_z = 1.592 + 0.028 * ((p.x / 0.088) ** 2)
            mouth_line = math.exp(-0.5 * (((p.z - smile_z) / 0.0085) ** 2)) * (1.0 - smoothstep(0.068, 0.095, abs(p.x)))
            col = mix_rgb(col, (0.12, 0.05, 0.02), clamp01(mouth_line * 0.85))
            # Slightly darker eye socket crease
            sock = math.exp(-0.5 * (((abs(p.x) - 0.068) / 0.052) ** 2 + ((p.z - 1.755) / 0.052) ** 2))
            col = mix_rgb(col, wood_dark, clamp01(sock * 0.35))
        return col

    r.build_voxel_part(
        "Log_Body",
        vol,
        wood_mat,
        voxel_size=0.0095,
        smooth_iters=10,
        decimate_ratio=0.52,
        paint_fn=paint_wood,
    )

    # 2. HUGE Glossy Protruding Expressive Eyeballs & Thick Carved Eyebrows (signature Tung Tung look!)
    for sgn in (-1.0, 1.0):
        ex = sgn * 0.068
        ez = 1.755
        ey = -0.205
        r.ellipsoid(
            f"Log_Eye_{'L' if sgn > 0 else 'R'}",
            (ex, ey, ez),
            (0.050, 0.036, 0.052),
            eye_mat,
            "Head",
            segments=28,
            rings=18,
            uv_spherical=True,
        )
        # Sculpted thick curved eyebrows
        r.sweep(
            f"Log_Brow_{'L' if sgn > 0 else 'R'}",
            [
                (ex - sgn * 0.048, ey - 0.010, ez + 0.060),
                (ex, ey - 0.018, ez + 0.072),
                (ex + sgn * 0.052, ey + 0.008, ez + 0.054),
            ],
            [0.011, 0.014, 0.009],
            brow_mat,
            "Head",
            segments=12,
        )

    # 3. Slim Wooden Hands with Grip.L / Grip.R
    r.hands(hand_mat, scale=0.86)

    # 4. Display-only Turned Wooden Baseball Bat (studio showcase only!)
    bat_mat = r.mat("Log_Bat", 0xA86128, roughness=0.42, coat=0.22)
    r.loft(
        "Log_BaseballBat",
        [
            (-0.78, 0.052, 0.052, 0.0, -0.34),
            (-0.52, 0.046, 0.046, 0.0, -0.24),
            (-0.22, 0.032, 0.032, 0.0, -0.10),
            (0.02, 0.019, 0.019, 0.0, 0.0),
            (0.10, 0.026, 0.026, 0.0, 0.04),
        ],
        bat_mat,
        None,
        segments=24,
        subdivisions=3,
    )
