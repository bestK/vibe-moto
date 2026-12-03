"""Seamless chubby yellow creature riders:
  - 01 滑稽 (捂肚大笑奶龙: reference-01.png — chubby seamless pear body, closed happy laughing eyes,
             wide open mouth with upper teeth & pink tongue, warm cream belly, grey-brown hands & webbed feet)
  - 06 奶娃 (codex-pet-naiwa: reference-06.png — upright cute pear creature, big glossy round watery eyes
             with catchlights, tiny gentle eyebrows, cute tiny smile, warm golden yellow, brown-grey hands & feet)
"""

from __future__ import annotations

import math

from mathutils import Vector

from rebuild_riders import VoxelVolume, clamp01, hex_rgb_lin, make_iris_texture_mat, mix_rgb, smoothstep


def _build_yellow_creature_body(r, *, name: str, yellow_hex: int, belly_hex: int, paw_hex: int, chubby_scale: float = 1.0):
    """Builds ONE silky-smooth seamless voxel-remeshed pear body + stubby legs + arms (ZERO hip ledges!)."""
    r.shoulder_rx = 0.245
    r.arm_r = 0.090
    r.hip_z = 0.66
    r.whole_head_blend = True

    yellow_rgb = hex_rgb_lin(yellow_hex)
    yellow_warm = hex_rgb_lin(0xE0A82E)
    belly_rgb = hex_rgb_lin(belly_hex)
    paw_rgb = hex_rgb_lin(paw_hex)

    body_mat = r.mat(f"{name}_BodyMat", yellow_hex, roughness=0.58, coat=0.10, paint=True)
    paw_mat = r.mat(f"{name}_PawMat", paw_hex, roughness=0.62, coat=0.06)

    vol = VoxelVolume()
    # Continuous smooth teardrop / pear silhouette from rounded crown down to big chubby belly!
    s = chubby_scale
    vol.loft(
        [
            (0.42, 0.195 * s, 0.175 * s, -0.055),
            (0.56, 0.285 * s, 0.255 * s, -0.072),
            (0.76, 0.325 * s, 0.295 * s, -0.088),  # Iconic chubby lower belly!
            (1.02, 0.305 * s, 0.270 * s, -0.080),
            (1.26, 0.258 * s, 0.220 * s, -0.065),
            (1.48, 0.205, 0.182, -0.056),
            (1.66, 0.168, 0.158, -0.054),
            (1.79, 0.125, 0.122, -0.052),
            (1.865, 0.068, 0.068, -0.050),
        ],
        segs=44,
        subdivisions=4,
    )
    # Chubby seamless yellow arms tapering cleanly toward grey-brown wrists
    vol.add_arms(r.anc, r_sh=0.095, r_el=0.078, r_wr=0.054, inset_x=0.14, z_drop=0.018, end_t=0.98)

    # Short stubby legs seamlessly merged into the underside of the pear belly (NO square hip shelf!)
    for side in ("L", "R"):
        p_up = r.anc[f"UpperLeg.{side}"]
        p_kn = r.anc[f"LowerLeg.{side}"]
        p_ft = r.anc[f"Foot.{side}"]
        vol.tube(
            [
                Vector((p_up.x * 0.96, p_up.y - 0.01, 0.68)),
                Vector((p_kn.x, p_kn.y, 0.45)),
                Vector((p_ft.x, p_ft.y, 0.085)),
            ],
            [0.105, 0.086, 0.068],
            segs=20,
        )
        # Cute stubby grey-brown 3-toed webbed feet seamlessly fused at the ankle!
        vol.sphere((p_ft.x, p_ft.y - 0.055, 0.044), (0.082, 0.122, 0.040), segs=20, rings=12)
        for tx_off in (-0.045, 0.0, 0.045):
            vol.sphere((p_ft.x + tx_off, p_ft.y - 0.155, 0.032), (0.026, 0.036, 0.024), segs=12, rings=8)

    def paint_creature(p: Vector, n: Vector):
        # Warm yellow gradient (brighter crown, subtly warmer lower shadows)
        col = mix_rgb(yellow_warm, yellow_rgb, smoothstep(0.40, 1.65, p.z))
        # Large smooth cream-white belly oval on front torso (matching reference-01 & reference-06!)
        if p.y < -0.06:
            bx = p.x / (0.228 * s)
            bz = (p.z - 0.94) / 0.365
            d = math.hypot(bx, bz)
            belly_m = (1.0 - smoothstep(0.76, 1.00, d)) * smoothstep(-0.08, -0.18, p.y)
            col = mix_rgb(col, belly_rgb, clamp01(belly_m))
        # Smooth organic gradient into grey-brown wrists/ankles/feet (signature nailong/naiwa look!)
        wrist_m = smoothstep(0.42, 0.51, abs(p.x)) * smoothstep(1.15, 1.28, p.z)
        foot_m = 1.0 - smoothstep(0.08, 0.20, p.z)
        col = mix_rgb(col, paw_rgb, clamp01(max(wrist_m, foot_m)))
        return col

    r.build_voxel_part(
        f"{name}_Body",
        vol,
        body_mat,
        voxel_size=0.011,
        smooth_iters=16,
        decimate_ratio=0.60,
        paint_fn=paint_creature,
    )
    r.hands(paw_mat, scale=0.96, fingers=4)


# ---------------------------------------------------------------------------
# 01 滑稽 — 捂肚大笑奶龙 (reference-01.png)
# ---------------------------------------------------------------------------
def build_laugh(r):
    _build_yellow_creature_body(r, name="Laugh", yellow_hex=0xF2CA52, belly_hex=0xEDE6D4, paw_hex=0x6A5F52, chubby_scale=1.04)

    eye_line_mat = r.mat("Laugh_EyeLine", 0x241710, roughness=0.45)
    mouth_in_mat = r.mat("Laugh_MouthDark", 0x2A110E, roughness=0.55)
    teeth_mat = r.mat("Laugh_Teeth", 0xF7F5F0, roughness=0.20, coat=0.45)
    tongue_mat = r.mat("Laugh_Tongue", 0xDE6B6E, roughness=0.35, coat=0.25)
    cheek_mat = r.mat("Laugh_Cheek", 0xF2C64B, roughness=0.55)

    # Iconic tightly-squinted happy closed laughing eyes (`> <` / `⌒ ⌒`) matching reference-01.png!
    for sgn in (-1.0, 1.0):
        r.sweep(
            f"Laugh_Eye_{'L' if sgn > 0 else 'R'}",
            [
                (sgn * 0.036, -0.222, 1.622),
                (sgn * 0.068, -0.214, 1.635),
                (sgn * 0.104, -0.192, 1.625),
            ],
            [0.008, 0.011, 0.007],
            eye_line_mat,
            "Head",
            segments=12,
        )
        # Soft squinting upper-cheek laugh puffs right beneath closed eyes
        r.ellipsoid(
            f"Laugh_CheekPuff_{'L' if sgn > 0 else 'R'}",
            (sgn * 0.088, -0.200, 1.592),
            (0.042, 0.025, 0.026),
            cheek_mat,
            "Head",
            segments=16,
            rings=10,
        )

    # Wide-open joyful laughing mouth with crisp upper teeth & pink tongue!
    r.ellipsoid(
        "Laugh_MouthCavity",
        (0.0, -0.224, 1.535),
        (0.072, 0.030, 0.048),
        mouth_in_mat,
        "Head",
        segments=24,
        rings=14,
        deform=lambda p: (
            p[0],
            p[1],
            # D-shaped open laughing grin: flatter top edge, deep joyful curve below!
            p[2] - 0.012 * (1.0 - (p[0] / 0.075) ** 2) if p[2] > 1.545 else p[2],
        ),
    )
    # Crisp white upper teeth bar inside open grin
    r.ellipsoid(
        "Laugh_UpperTeeth",
        (0.0, -0.238, 1.556),
        (0.054, 0.018, 0.014),
        teeth_mat,
        "Head",
        segments=20,
        rings=10,
    )
    # Cute pink tongue peeking at bottom of open grin
    r.ellipsoid(
        "Laugh_Tongue",
        (0.0, -0.238, 1.512),
        (0.038, 0.018, 0.018),
        tongue_mat,
        "Head",
        segments=18,
        rings=10,
    )


# ---------------------------------------------------------------------------
# 06 奶娃 — codex-pet-naiwa (reference-06.png)
# ---------------------------------------------------------------------------
def build_naiwa(r):
    _build_yellow_creature_body(r, name="Naiwa", yellow_hex=0xF7C93B, belly_hex=0xF3EBD6, paw_hex=0x6A5844, chubby_scale=0.98)

    eye_mat = make_iris_texture_mat("Naiwa_Eye", iris_hex=0x2B190C, outer_hex=0x0E0703, pupil_r=0.28, iris_r=0.45, glossy=True)
    brow_mat = r.mat("Naiwa_Brow", 0x5C4328, roughness=0.55)
    mouth_mat = r.mat("Naiwa_Mouth", 0x4E3622, roughness=0.52)

    # Big adorable glossy round watery eyes matching codex-pet-naiwa reference-06.png!
    for sgn in (-1.0, 1.0):
        ex = sgn * 0.068
        ez = 1.655
        ey = -0.198
        r.ellipsoid(
            f"Naiwa_Eye_{'L' if sgn > 0 else 'R'}",
            (ex, ey, ez),
            (0.038, 0.028, 0.040),
            eye_mat,
            "Head",
            segments=28,
            rings=18,
            uv_spherical=True,
        )
        # Cute small gentle curved eyebrows sitting above his big round eyes
        r.sweep(
            f"Naiwa_Brow_{'L' if sgn > 0 else 'R'}",
            [
                (ex - sgn * 0.024, ey - 0.012, ez + 0.048),
                (ex, ey - 0.015, ez + 0.054),
                (ex + sgn * 0.024, ey - 0.008, ez + 0.046),
            ],
            [0.0045, 0.006, 0.004],
            brow_mat,
            "Head",
            segments=10,
        )

    # Cute tiny neutral curved mouth line right between his chubby cheeks!
    r.sweep(
        "Naiwa_Mouth",
        [(-0.026, -0.222, 1.592), (0.0, -0.228, 1.586), (0.026, -0.222, 1.592)],
        [0.0042, 0.0055, 0.0042],
        mouth_mat,
        "Head",
        segments=10,
    )
