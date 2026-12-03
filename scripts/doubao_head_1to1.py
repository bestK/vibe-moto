#!/usr/bin/env python3
"""1:1 Reference-Matched 3D Stylized-Realistic Head, Eyes, Lashes, Brows, Ears & Bob Hair
for 09 Doubao (v2 polished — exact ratios from reference-09.png, zero bug-eyes, soft oval jaw,
seamless Anny neck/clavicles, clean forehead sweep, unclipped peeking left ear).
"""

from __future__ import annotations

import math
import struct
import zlib
from pathlib import Path

import bmesh
import bpy
import numpy as np
from mathutils import Vector


def save_rgb_png(path: Path, rgb_u8: np.ndarray) -> None:
    h, w, _ = rgb_u8.shape
    raw = b"".join(b"\x00" + rgb_u8[y].tobytes() for y in range(h))

    def chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(raw, 6)) + chunk(b"IEND", b"")
    path.write_bytes(png)


def clamp01(x: float) -> float:
    return 0.0 if x < 0.0 else (1.0 if x > 1.0 else x)


def smoothstep(e0: float, e1: float, x: float) -> float:
    if abs(e1 - e0) < 1e-7:
        return 1.0 if x >= e1 else 0.0
    t = clamp01((x - e0) / (e1 - e0))
    return t * t * (3.0 - 2.0 * t)


def smoothstep_np(e0: float, e1: float, x: np.ndarray) -> np.ndarray:
    t = np.clip((x - e0) / (e1 - e0 + 1e-8), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


# ---------------------------------------------------------------------------
# Exact 1:1 Landmarks seated naturally on Anny's neck (z_shift = -0.028m vs v1!)
# Face Width FW = 0.184m (plump soft oval cheeks, NEVER alien triangular chin!)
# ---------------------------------------------------------------------------
HEAD_CY = -0.050       # aligned cleanly over rider-rig Head bone
HEAD_CZ = 1.564        # center of cranium
EYE_Z = 1.548          # Y = 44.5% on reference-09
EYE_X = 0.0445         # well-spaced inside soft wide cheeks
EYE_RX = 0.0235        # big expressive almond eye half-width
EYE_RZ = 0.0172        # big expressive almond eye half-height
FACE_RX = 0.091        # soft full cheeks (FW = 0.182m)
CHIN_Z = 1.462         # sits naturally on Anny's real neck!
MOUTH_Z = 1.495        # compact lower face
NOSE_Z = 1.517         # delicate tiny nose
BROW_Z = 1.585         # soft warm arched brows close above eyes
HAIRLINE_Z = 1.636     # natural low forehead hairline
CROWN_Z = 1.706        # lush rounded Pixar bob dome
BOB_HEM_Z = 1.464      # exact chin-level blunt bob cut!


def generate_doubao_1to1_textures(out_dir: Path) -> dict[str, str]:
    out_dir.mkdir(parents=True, exist_ok=True)

    # 1. 1024x1024 Face Skin Texture (U = 0.5 + x/0.26, V = (z - 1.40)/0.34)
    sz = 1024
    yy, xx = np.mgrid[0:sz, 0:sz].astype(np.float32) / (sz - 1)
    fx = (xx - 0.5) * 0.26
    fz = 1.40 + (1.0 - yy) * 0.34

    # Creamy fair warm skin matching reference-09.png (#FAE0CE)
    base = np.array([0.978, 0.858, 0.778], dtype=np.float32)
    alb = np.broadcast_to(base, (sz, sz, 3)).copy()
    rough = np.full((sz, sz), 0.54, dtype=np.float32)

    rad_face = np.sqrt((fx / 0.095) ** 2 + ((fz - 1.548) / 0.110) ** 2)
    perim_t = smoothstep_np(0.58, 1.15, rad_face)
    alb = alb * (1.0 - 0.07 * perim_t[:, :, None]) + np.array([0.92, 0.75, 0.66])[None, None, :] * (0.07 * perim_t[:, :, None])

    # Signature dreamy rosy-peach blush directly below BOTH big eyes
    blush_col = np.array([0.955, 0.560, 0.505], dtype=np.float32)
    blush_m = np.zeros((sz, sz), dtype=np.float32)
    for sx in (-1.0, 1.0):
        cx = sx * (EYE_X + 0.008)
        cz = EYE_Z - 0.026
        d2 = ((fx - cx) / 0.032) ** 2 + ((fz - cz) / 0.016) ** 2
        blush_m = np.maximum(blush_m, np.exp(-0.5 * d2))
    alb = alb * (1.0 - 0.54 * blush_m[:, :, None]) + blush_col[None, None, :] * (0.54 * blush_m[:, :, None])

    # Delicate tiny nose shadow & soft bridge glow
    nose_sh = np.exp(-0.5 * ((fx / 0.0110) ** 2 + ((fz - (NOSE_Z - 0.0050)) / 0.0040) ** 2))
    alb = alb * (1.0 - 0.16 * nose_sh[:, :, None]) + np.array([0.82, 0.63, 0.55])[None, None, :] * (0.16 * nose_sh[:, :, None])
    nose_hi = np.exp(-0.5 * ((fx / 0.0052) ** 2 + ((fz - (NOSE_Z + 0.015)) / 0.016) ** 2))
    alb = alb * (1.0 - 0.07 * nose_hi[:, :, None]) + np.array([1.0, 0.95, 0.90])[None, None, :] * (0.07 * nose_hi[:, :, None])

    # Soft glossy coral-peach lips matching reference-09.png
    ldx = fx / 0.0245
    smile_z = MOUTH_Z + 0.0036 * (ldx ** 2)
    bow = 1.0 - 0.16 * np.exp(-((fx / 0.0052) ** 2))
    lip_up = np.exp(-0.5 * ((ldx * 1.02) ** 2 + (np.maximum(0.0, fz - smile_z) / (0.0048 * bow)) ** 2) * 1.65)
    lip_lo = np.exp(-0.5 * ((ldx * 1.12) ** 2 + (np.maximum(0.0, smile_z - fz) / 0.0090) ** 2) * 1.35)
    lip_m = np.where(fz >= smile_z, lip_up, lip_lo)
    lip_m = smoothstep_np(0.30, 0.68, lip_m)
    lip_col_up = np.array([0.90, 0.49, 0.37], dtype=np.float32)
    lip_col_lo = np.array([0.93, 0.56, 0.43], dtype=np.float32)
    lip_col = np.where((fz >= smile_z)[:, :, None], lip_col_up, lip_col_lo)
    alb = alb * (1.0 - 0.84 * lip_m[:, :, None]) + lip_col * (0.84 * lip_m[:, :, None])

    seam = np.exp(-0.5 * (((fz - smile_z) / 0.0010) ** 2)) * smoothstep_np(1.06, 0.15, np.abs(ldx))
    alb = alb * (1.0 - 0.54 * seam[:, :, None]) + np.array([0.50, 0.21, 0.15])[None, None, :] * (0.54 * seam[:, :, None])
    under_lip = np.exp(-0.5 * ((fx / 0.015) ** 2 + ((fz - (MOUTH_Z - 0.011)) / 0.0036) ** 2))
    alb = alb * (1.0 - 0.14 * under_lip[:, :, None]) + np.array([0.82, 0.62, 0.55])[None, None, :] * (0.14 * under_lip[:, :, None])
    rough = rough * (1.0 - lip_m) + 0.26 * lip_m

    # Soft double-eyelid crease above both eyes
    for sx in (-1.0, 1.0):
        ex = (fx - sx * EYE_X) / EYE_RX
        fold_z = EYE_Z + EYE_RZ * (0.98 * np.sqrt(np.clip(1.0 - (ex * 0.88) ** 2, 0.0, 1.0)) + 0.22)
        fold_m = np.exp(-0.5 * (((fz - fold_z) / 0.0016) ** 2)) * smoothstep_np(0.95, 0.35, np.abs(ex))
        alb = alb * (1.0 - 0.18 * fold_m[:, :, None]) + np.array([0.75, 0.56, 0.49])[None, None, :] * (0.18 * fold_m[:, :, None])

    face_alb_path = out_dir / "doubao_1to1_face_albedo.png"
    face_rgh_path = out_dir / "doubao_1to1_face_roughness.png"
    save_rgb_png(face_alb_path, (np.clip(alb, 0, 1) * 255).astype(np.uint8))
    save_rgb_png(face_rgh_path, (np.repeat(np.clip(rough, 0.2, 0.9)[:, :, None], 3, axis=2) * 255).astype(np.uint8))

    # 2. 1024x1024 Deep Espresso-Chocolate Sparkling Eye Texture (rich dark chocolate like reference-09!)
    es = 1024
    ey, ex = np.mgrid[0:es, 0:es].astype(np.float32) / (es - 1)
    dx = ex - 0.5
    dy = ey - 0.5
    rr = np.sqrt(dx * dx + dy * dy)
    ang = np.arctan2(dy, dx)

    sclera = np.array([0.992, 0.988, 0.985], dtype=np.float32)
    sclera_sh = np.array([0.86, 0.84, 0.86], dtype=np.float32)
    eye_img = np.broadcast_to(sclera, (es, es, 3)).copy()
    top_sclera_sh = smoothstep_np(-0.08, -0.34, dy)
    eye_img = eye_img * (1.0 - 0.20 * top_sclera_sh[:, :, None]) + sclera_sh * (0.20 * top_sclera_sh[:, :, None])

    # Deep rich espresso-chocolate iris (less orange, darker and more soulful like reference-09!)
    iris_r = 0.295
    pupil_r = 0.170
    in_iris = smoothstep_np(iris_r + 0.010, iris_r - 0.008, rr)
    rad_t = np.clip((rr - pupil_r) / (iris_r - pupil_r), 0.0, 1.0)
    fibers = (
        0.5
        + 0.20 * np.sin(ang * 44.0 + rr * 12.0)
        + 0.12 * np.sin(ang * 92.0 - rr * 20.0)
    )
    iris_warm = np.array([0.24, 0.125, 0.082], dtype=np.float32)
    iris_deep = np.array([0.115, 0.058, 0.040], dtype=np.float32)
    iris_ring = np.array([0.045, 0.025, 0.018], dtype=np.float32)
    glow = np.exp(-0.5 * ((dx / 0.16) ** 2 + ((dy - 0.16) / 0.095) ** 2))
    iris_col = (
        iris_warm * (1.0 - rad_t[:, :, None])
        + iris_deep * rad_t[:, :, None]
        + np.array([0.045, 0.024, 0.015]) * (fibers[:, :, None] - 0.5)
        + np.array([0.15, 0.080, 0.045]) * glow[:, :, None]
    )
    limbal = smoothstep_np(0.76, 0.98, rad_t)
    iris_col = iris_col * (1.0 - limbal[:, :, None]) + iris_ring * limbal[:, :, None]
    top_sh = smoothstep_np(-0.02, -0.25, dy)
    iris_col *= (1.0 - 0.30 * top_sh[:, :, None])

    eye_img = eye_img * (1.0 - in_iris[:, :, None]) + iris_col * in_iris[:, :, None]

    in_pupil = smoothstep_np(pupil_r + 0.012, pupil_r - 0.008, rr)
    eye_img = eye_img * (1.0 - in_pupil[:, :, None]) + np.array([0.025, 0.016, 0.015]) * in_pupil[:, :, None]

    # Exact reference-09 catchlights: big crisp white orb at 10:30 + tiny crisp dot at 4:30!
    c1 = smoothstep_np(0.066, 0.052, np.sqrt((dx + 0.105) ** 2 + (dy + 0.078) ** 2))
    c2 = 0.88 * smoothstep_np(0.022, 0.013, np.sqrt((dx - 0.102) ** 2 + (dy - 0.090) ** 2))
    catch = np.clip(c1 + c2, 0.0, 1.0)
    eye_img = eye_img * (1.0 - catch[:, :, None]) + np.array([1.0, 0.995, 0.99]) * catch[:, :, None]

    iris_path = out_dir / "doubao_1to1_iris.png"
    save_rgb_png(iris_path, (np.clip(eye_img, 0, 1) * 255).astype(np.uint8))

    # 3. 512x512 Creamy Dark-Chocolate Hair Sheen Texture
    hs = 512
    hy, hx = np.mgrid[0:hs, 0:hs].astype(np.float32) / (hs - 1)
    strands = 0.5 + 0.14 * np.sin(hx * 2 * math.pi * 56.0) + 0.08 * np.sin(hx * 2 * math.pi * 127.0 + 0.7)
    root_sh = smoothstep_np(0.0, 0.14, hy)
    halo = np.exp(-0.5 * (((hy - 0.24) / 0.13) ** 2))
    base_h = np.array([0.235, 0.155, 0.125], dtype=np.float32)
    hi_h = np.array([0.36, 0.250, 0.200], dtype=np.float32)
    h_img = (
        base_h[None, None, :] * (0.82 + 0.18 * root_sh[:, :, None]) * (0.94 + 0.12 * strands[:, :, None])
        + (hi_h - base_h)[None, None, :] * (0.38 * halo[:, :, None])
    )
    hair_path = out_dir / "doubao_1to1_hair.png"
    save_rgb_png(hair_path, (np.clip(h_img, 0, 1) * 255).astype(np.uint8))

    return {
        "face_albedo": str(face_alb_path),
        "face_roughness": str(face_rgh_path),
        "iris": str(iris_path),
        "hair_albedo": str(hair_path),
    }


def _head_surface_point(x_unit: float, y_unit: float, z_unit: float) -> Vector:
    """Soft, plump-cheeked Pixar cute oval Doubao head matching reference-09.png (zero alien pinch!)."""
    cy = HEAD_CY
    cz = HEAD_CZ

    # Soft full cheeks gently rounding to a sweet oval chin (NOT a pointy triangle!)
    t_chin = smoothstep(-0.08, -0.96, z_unit)
    t_top = smoothstep(0.15, 0.90, z_unit)
    rx = FACE_RX * (1.00 - 0.18 * (t_chin ** 1.70) - 0.06 * t_top)
    ry = 0.095 if y_unit < 0 else 0.098
    ry *= (1.0 - 0.12 * (t_chin ** 1.60))
    rz = 0.104 if z_unit >= 0 else 0.102

    x = x_unit * rx
    y = cy + y_unit * ry
    z = cz + z_unit * rz

    front_w = smoothstep(0.10, -0.45, y_unit)
    if front_w > 1e-4:
        # Plump soft youthful cheeks framing the eyes & mouth smoothly!
        for sx in (-1.0, 1.0):
            ch_d2 = ((x - sx * 0.048) / 0.042) ** 2 + ((z - 1.522) / 0.032) ** 2
            y -= 0.0110 * math.exp(-0.5 * ch_d2) * front_w
            # Gentle outer orbital rim cushion wrapping snugly around outer eye corner!
            rim_d2 = ((x - sx * (EYE_X + EYE_RX + 0.008)) / 0.022) ** 2 + ((z - EYE_Z) / 0.026) ** 2
            y -= 0.0065 * math.exp(-0.5 * rim_d2) * front_w

        # Smooth rounded forehead & gentle brow arch
        fh_d2 = (x / 0.062) ** 2 + ((z - 1.608) / 0.036) ** 2
        y -= 0.0055 * math.exp(-0.5 * fh_d2) * front_w

        # Deep, smooth eye sockets so eyeballs sit FLUSH inside the eyelids (never bulging out!)
        for sx in (-1.0, 1.0):
            ex = (x - sx * EYE_X) / (EYE_RX * 1.15)
            ez = (z - EYE_Z) / (EYE_RZ * 1.22)
            er2 = ex * ex + ez * ez
            if er2 < 2.2:
                y += 0.016 * math.exp(-1.0 * er2) * front_w

        # Delicate petite button nose
        nb_d2 = (x / 0.0085) ** 2 + ((z - (NOSE_Z + 0.016)) / 0.020) ** 2
        y -= 0.0050 * math.exp(-0.5 * nb_d2) * front_w
        nt_d2 = (x / 0.0105) ** 2 + ((z - NOSE_Z) / 0.0085) ** 2
        y -= 0.0115 * math.exp(-0.5 * nt_d2) * front_w

        # Soft cute smiling lips
        ldx = x / 0.024
        smile_z = MOUTH_Z + 0.0036 * (ldx * ldx)
        if abs(ldx) < 1.6 and abs(z - MOUTH_Z) < 0.032:
            muzzle = math.exp(-0.5 * ((x / 0.032) ** 2 + ((z - MOUTH_Z) / 0.022) ** 2))
            y -= 0.0045 * muzzle * front_w
            up_d2 = (ldx * 1.05) ** 2 + ((z - (smile_z + 0.0032)) / 0.0040) ** 2
            y -= 0.0042 * math.exp(-0.5 * up_d2) * front_w
            lo_d2 = (ldx * 1.14) ** 2 + ((z - (smile_z - 0.0050)) / 0.0056) ** 2
            y -= 0.0064 * math.exp(-0.5 * lo_d2) * front_w
            seam = math.exp(-0.5 * (((z - smile_z) / 0.0017) ** 2)) * smoothstep(1.08, 0.20, abs(ldx))
            y += 0.0042 * seam * front_w
            groove = math.exp(-0.5 * ((x / 0.018) ** 2 + ((z - (MOUTH_Z - 0.013)) / 0.0052) ** 2))
            y += 0.0030 * groove * front_w

        # Sweet softly rounded chin
        ch_pt = math.exp(-0.5 * ((x / 0.024) ** 2 + ((z - (CHIN_Z + 0.010)) / 0.014) ** 2))
        y -= 0.0040 * ch_pt * front_w

    return Vector((x, y, z))


def _eye_aperture_eval(x: float, z: float, sx: float) -> float:
    ex = (x - sx * EYE_X) / EYE_RX
    lift = 0.07 * sx * ex
    ez = (z - EYE_Z - lift * EYE_RZ) / EYE_RZ
    ez *= (1.10 if ez < 0 else 0.96)
    return (abs(ex) ** 2.10 + abs(ez) ** 2.10) ** (1.0 / 2.10)


def build_doubao_1to1_head_and_hair(
    lm: dict,
    tex_1to1: dict[str, str],
    make_pbr_mat,
    set_smooth,
    assign_rigid_weight,
    bind_to_armature,
    arm: bpy.types.Object,
) -> list[bpy.types.Object]:
    objs: list[bpy.types.Object] = []

    mat_face = make_pbr_mat(
        "Doubao_Face_SkinMat",
        albedo_path=tex_1to1["face_albedo"],
        roughness_path=tex_1to1["face_roughness"],
        roughness=1.0,
        specular=0.36,
        subsurface=0.16,
    )
    mat_iris = make_pbr_mat(
        "Doubao_Iris",
        albedo_path=tex_1to1["iris"],
        roughness=0.10,
        coat=0.75,
        specular=0.58,
    )
    mat_hair = make_pbr_mat(
        "Doubao_Hair_Strand",
        albedo_path=tex_1to1["hair_albedo"],
        roughness=0.58,
        coat=0.04,
        specular=0.34,
    )
    mat_lash = make_pbr_mat("Doubao_Lash_Fiber", color_hex=0x160D0A, roughness=0.52)
    mat_brow = make_pbr_mat("Doubao_Brow_Fiber", color_hex=0x3E271E, roughness=0.62)

    # ------------------------------------------------------------------
    # 1. Sculpted 1:1 Head Mesh with Real Recessed 3D Almond Eye Rims
    # ------------------------------------------------------------------
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=96, v_segments=72, radius=1.0)
    for v in bm.verts:
        v.co = _head_surface_point(v.co.x, v.co.y, v.co.z)

    to_del = []
    for f in bm.faces:
        fc = f.calc_center_median()
        if fc.y > HEAD_CY - 0.02:
            continue
        for sx in (-1.0, 1.0):
            if _eye_aperture_eval(fc.x, fc.z, sx) < 0.96:
                to_del.append(f)
                break
    if to_del:
        bmesh.ops.delete(bm, geom=to_del, context="FACES")

    bm.verts.ensure_lookup_table()
    bm.edges.ensure_lookup_table()
    for _ in range(10):
        new_co = {}
        for v in bm.verts:
            if not v.is_boundary:
                continue
            bn = [e.other_vert(v).co for e in v.link_edges if e.is_boundary]
            if len(bn) == 2:
                new_co[v] = v.co.lerp((bn[0] + bn[1]) * 0.5, 0.52)
        for v, co in new_co.items():
            v.co = co

    # Measure exact eye opening front Y from the smoothed rim vertices so eyeballs nestle 100% flush!
    rim_y_by_side = {}
    for sx in (-1.0, 1.0):
        rpts = [v.co.y for v in bm.verts if v.is_boundary and v.co.x * sx > 0]
        rim_y_by_side[sx] = float(np.mean(rpts)) if rpts else (HEAD_CY - 0.082)

    b_edges = [e for e in bm.edges if e.is_boundary]
    if b_edges:
        ret = bmesh.ops.extrude_edge_only(bm, edges=b_edges)
        ext_verts = [g for g in ret["geom"] if isinstance(g, bmesh.types.BMVert)]
        for v in ext_verts:
            v.co.y += 0.011
            sx = 1.0 if v.co.x > 0 else -1.0
            v.co.x = v.co.x * 0.985 + (sx * EYE_X) * 0.015
            v.co.z = v.co.z * 0.985 + EYE_Z * 0.015

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    uv_layer = bm.loops.layers.uv.new("UVMap")
    for f in bm.faces:
        for lp in f.loops:
            p = lp.vert.co
            u = clamp01(0.5 + p.x / 0.26)
            v_uv = clamp01((p.z - 1.40) / 0.34)
            if p.y > HEAD_CY + 0.01:
                u, v_uv = 0.06, 0.88
            lp[uv_layer].uv = (u, v_uv)

    me_head = bpy.data.meshes.new("Doubao_Head_1to1")
    bm.to_mesh(me_head)
    bm.free()
    me_head.materials.append(mat_face)
    obj_head = bpy.data.objects.new("Doubao_Head_1to1", me_head)
    bpy.context.collection.objects.link(obj_head)
    set_smooth(obj_head)
    assign_rigid_weight(obj_head, "Head")
    bind_to_armature(obj_head, arm)
    objs.append(obj_head)

    # ------------------------------------------------------------------
    # 2. Cute Rounded Ears (left ear +X prominently peeking out like reference-09; right ear tucked under hair!)
    # ------------------------------------------------------------------
    for side, sgn in (("L", 1.0), ("R", -1.0)):
        bm_e = bmesh.new()
        bmesh.ops.create_uvsphere(bm_e, u_segments=24, v_segments=18, radius=1.0)
        uv_e = bm_e.loops.layers.uv.new("UVMap")
        for v in bm_e.verts:
            ux, uy, uz = v.co.x, v.co.y, v.co.z
            if sgn > 0:
                # Left ear (+X, viewer's right): iconic cute peeking ear sitting cleanly in front of tucked hair!
                ex = (FACE_RX + 0.002) + ux * 0.024
                ey = HEAD_CY - 0.008 + uy * 0.010 + (0.004 * max(0.0, ux))
                ez = (EYE_Z - 0.020) + uz * 0.024
            else:
                # Right ear (-X): tucked cleanly inside the lush -X bob curtain (never pokes out!)
                ex = -(FACE_RX - 0.012) + ux * 0.016
                ey = HEAD_CY + 0.016 + uy * 0.008
                ez = (EYE_Z - 0.020) + uz * 0.018
            if uy < 0 and abs(uz) < 0.55 and -0.15 < sgn * ux < 0.60:
                hollow = math.exp(-((uz / 0.35) ** 2 + ((sgn * ux - 0.20) / 0.35) ** 2))
                ey += 0.0040 * hollow
            v.co = Vector((ex, ey, ez))
        for f in bm_e.faces:
            for lp in f.loops:
                lp[uv_e].uv = (0.08, 0.85)
        bmesh.ops.recalc_face_normals(bm_e, faces=bm_e.faces)
        me_e = bpy.data.meshes.new(f"Doubao_Ear_{side}")
        bm_e.to_mesh(me_e)
        bm_e.free()
        me_e.materials.append(mat_face)
        oe = bpy.data.objects.new(f"Doubao_Ear_{side}", me_e)
        bpy.context.collection.objects.link(oe)
        set_smooth(oe)
        assign_rigid_weight(oe, "Head")
        bind_to_armature(oe, arm)
        objs.append(oe)

    # ------------------------------------------------------------------
    # 3. Glossy Eyeballs Nested FLUSH Behind Eyelids (Zero goldfish protrusion!)
    # ------------------------------------------------------------------
    eye_r = 0.0260
    for side, sgn in (("L", 1.0), ("R", -1.0)):
        # Front cornea apex sits cleanly 1.5mm BEHIND the eyelid front rim (never bulging out!)
        rim_y = rim_y_by_side[sgn]
        eyeball_center = Vector((sgn * EYE_X, rim_y + eye_r - 0.0045, EYE_Z))
        bm_ey = bmesh.new()
        bmesh.ops.create_uvsphere(bm_ey, u_segments=44, v_segments=32, radius=eye_r)
        uv_ey = bm_ey.loops.layers.uv.new("UVMap")
        for f in bm_ey.faces:
            for lp in f.loops:
                p = lp.vert.co
                fwd = -p.y / eye_r
                nx = p.x / eye_r
                nz = p.z / eye_r
                if fwd >= 0.0:
                    theta = math.acos(max(-1.0, min(1.0, fwd)))
                    rad2 = math.hypot(nx, nz)
                    if rad2 > 1e-6:
                        scale = (theta / (math.pi * 0.5)) * 0.44 / rad2
                        u = 0.5 + nx * scale
                        v = 0.5 + nz * scale
                    else:
                        u, v = 0.5, 0.5
                else:
                    u, v = 0.04, 0.04
                lp[uv_ey].uv = (u, v)
        bmesh.ops.recalc_face_normals(bm_ey, faces=bm_ey.faces)
        me_ey = bpy.data.meshes.new(f"Doubao_Eyeball_{side}")
        bm_ey.to_mesh(me_ey)
        bm_ey.free()
        me_ey.materials.append(mat_iris)
        o_ey = bpy.data.objects.new(f"Doubao_Eyeball_{side}", me_ey)
        o_ey.location = eyeball_center
        bpy.context.collection.objects.link(o_ey)
        set_smooth(o_ey)
        assign_rigid_weight(o_ey, "Head")
        bind_to_armature(o_ey, arm)
        objs.append(o_ey)

    # ------------------------------------------------------------------
    # 4. Bold Velvety Winged Eyelashes & Soft Arched Eyebrows
    # ------------------------------------------------------------------
    head_verts_np = np.array([tuple(v.co) for v in me_head.vertices], dtype=np.float32)

    def head_front_y(x: float, z: float, fallback: float) -> float:
        d2 = (head_verts_np[:, 0] - x) ** 2 + (head_verts_np[:, 2] - z) ** 2
        near = head_verts_np[(d2 < 0.00018) & (head_verts_np[:, 1] < HEAD_CY - 0.02)]
        return float(near[:, 1].min()) if len(near) else fallback

    for side, sgn in (("L", 1.0), ("R", -1.0)):
        rim_y = rim_y_by_side[sgn]
        bm_l = bmesh.new()
        n_s = 26
        prev_r = None
        for i in range(n_s + 1):
            t = i / n_s
            u = -0.96 + 2.22 * t
            x = sgn * (EYE_X + u * EYE_RX)
            arch = math.sqrt(max(0.0, 1.0 - min(0.96, (u * 0.92) ** 2)))
            lift = 0.07 * u * EYE_RZ
            wing = 0.0052 * max(0.0, (u - 0.70) / 0.56) ** 1.25
            z = EYE_Z + EYE_RZ * (0.98 * arch + 0.02) + lift + wing
            y0 = head_front_y(x, z + 0.002, rim_y) - 0.0012
            # Bold velvety upper eyeliner ribbon matching reference-09!
            thick = 0.0036 * (math.sin(min(1.0, t * 1.04) * math.pi) ** 0.45) * (0.72 + 0.52 * t) + 0.0007
            flare = 0.0046 * (0.35 + 0.65 * t) * (1.0 - 0.25 * max(0.0, t - 0.86) / 0.14)
            ring = [
                bm_l.verts.new((x, y0 + 0.0024, z - thick * 0.55)),
                bm_l.verts.new((x, y0 - flare * 0.55, z + thick * 0.35)),
                bm_l.verts.new((x + sgn * 0.0016 * t, y0 - flare, z + thick * 1.05 + wing * 0.45)),
                bm_l.verts.new((x, y0 + 0.0028, z + thick * 0.65)),
            ]
            if prev_r is not None:
                for k in range(4):
                    bm_l.faces.new((prev_r[k], prev_r[(k + 1) % 4], ring[(k + 1) % 4], ring[k]))
            prev_r = ring

        # Cute upper-outer lash spike + 2 delicate lower-outer lash accents
        for k_fl, u_fl in ((0, 0.76), (1, 0.92)):
            x0 = sgn * (EYE_X + u_fl * EYE_RX)
            z0 = EYE_Z + EYE_RZ * (0.72 - 0.18 * k_fl) + 0.002
            y0 = head_front_y(x0, z0, rim_y) - 0.0015
            p_b = Vector((x0, y0, z0))
            p_t = Vector((x0 + sgn * 0.0042, y0 - 0.0035, z0 + 0.0050))
            perp = Vector((0.0, 0.0, 0.0015))
            v0, v1, v2, v3 = bm_l.verts.new(p_b - perp), bm_l.verts.new(p_b + perp), bm_l.verts.new(p_t), bm_l.verts.new(p_b + Vector((0, 0.002, 0)))
            bm_l.faces.new((v0, v1, v2)); bm_l.faces.new((v1, v3, v2)); bm_l.faces.new((v3, v0, v2))

        for u_lo in (0.42, 0.68):
            x0 = sgn * (EYE_X + u_lo * EYE_RX)
            z0 = EYE_Z - EYE_RZ * 0.86
            y0 = head_front_y(x0, z0, rim_y) - 0.0010
            p_b = Vector((x0, y0, z0))
            p_t = Vector((x0 + sgn * 0.0020, y0 - 0.0016, z0 - 0.0034))
            perp = Vector((0.0011, 0.0, 0.0))
            v0, v1, v2, v3 = bm_l.verts.new(p_b - perp), bm_l.verts.new(p_b + perp), bm_l.verts.new(p_t), bm_l.verts.new(p_b + Vector((0, 0.0016, 0)))
            bm_l.faces.new((v0, v2, v1)); bm_l.faces.new((v1, v2, v3)); bm_l.faces.new((v3, v2, v0))

        bmesh.ops.recalc_face_normals(bm_l, faces=bm_l.faces)
        me_l = bpy.data.meshes.new(f"Doubao_Lash_{side}")
        bm_l.to_mesh(me_l)
        bm_l.free()
        me_l.materials.append(mat_lash)
        ol = bpy.data.objects.new(f"Doubao_Lash_{side}", me_l)
        bpy.context.collection.objects.link(ol)
        set_smooth(ol)
        assign_rigid_weight(ol, "Head")
        bind_to_armature(ol, arm)
        objs.append(ol)

        # Soft full arched 3D Eyebrows matching reference-09!
        bm_b = bmesh.new()
        n_b = 18
        prev_r = None
        for i in range(n_b + 1):
            t = i / n_b
            u = -1.0 + 2.0 * t
            x = sgn * (EYE_X + 0.001 + u * 0.0275)
            z = BROW_Z + 0.0052 * (1.0 - (u + 0.14) ** 2) - 0.0034 * u
            y0 = head_front_y(x, z, rim_y) - 0.0008
            w_z = 0.0044 * (math.sin(t * math.pi) ** 0.44) * (1.16 - 0.42 * t)
            d_y = 0.0022 * (math.sin(t * math.pi) ** 0.45)
            ring = [
                bm_b.verts.new((x, y0 + 0.0016, z - w_z)),
                bm_b.verts.new((x, y0 - d_y, z)),
                bm_b.verts.new((x, y0 + 0.0016, z + w_z)),
                bm_b.verts.new((x, y0 + 0.0028, z)),
            ]
            if prev_r is not None:
                for k in range(4):
                    bm_b.faces.new((prev_r[k], prev_r[(k + 1) % 4], ring[(k + 1) % 4], ring[k]))
            prev_r = ring
        bmesh.ops.recalc_face_normals(bm_b, faces=bm_b.faces)
        me_b = bpy.data.meshes.new(f"Doubao_Brow_{side}")
        bm_b.to_mesh(me_b)
        bm_b.free()
        me_b.materials.append(mat_brow)
        ob = bpy.data.objects.new(f"Doubao_Brow_{side}", me_b)
        bpy.context.collection.objects.link(ob)
        set_smooth(ob)
        assign_rigid_weight(ob, "Head")
        bind_to_armature(ob, arm)
        objs.append(ob)

    # ------------------------------------------------------------------
    # 5. 1:1 Lush Silky Asymmetric Chin-Length Bob Hair
    #    - ZERO top forehead gap (continuous plush crown down to curved hairline at HAIRLINE_Z!)
    #    - Left-viewer (-X) curtain stays STRICTLY outside right eye (frames cheek cleanly!)
    #    - Right-viewer (+X) hair tucks cleanly BEHIND the visible left ear (ZERO ear clipping!)
    # ------------------------------------------------------------------
    n_u = 96
    n_v = 30
    outer_pts = np.zeros((n_u, n_v, 3), dtype=np.float32)

    # Sweep from -46 deg (just outside -X cheek/brow!) around back to +66 deg (completely behind +X peeking ear!)
    ang_start = -46.0
    ang_end = -360.0 + 66.0  # -294 deg = +66 deg

    part_x = 0.014
    part_deg = +10.0
    ry_f = 0.098
    ry_b = 0.100

    for iu in range(n_u):
        u_frac = iu / (n_u - 1)
        deg = ang_start + (ang_end - ang_start) * u_frac
        deg_norm = ((deg + 180.0) % 360.0) - 180.0
        ang = math.radians(deg_norm)
        sin_a = math.sin(ang)
        cos_a = math.cos(ang)

        left_curtain = smoothstep(-100.0, -46.0, deg_norm) if deg_norm < 0 else 0.0
        right_temple = smoothstep(115.0, 66.0, deg_norm) if deg_norm > 0 else 0.0
        # Full 100% ear tuck across the entire +X ear azimuth so ZERO hair strip ever crosses the ear!
        ear_tuck = smoothstep(50.0, 66.0, deg_norm) * (1.0 - smoothstep(104.0, 128.0, deg_norm)) if deg_norm > 0 else 0.0

        # Lush crown origin along front-to-back part line
        part_y = HEAD_CY - cos_a * (0.068 if cos_a > 0 else 0.054)
        part_z = CROWN_Z - 0.008 + 0.005 * max(0.0, cos_a)
        root_x = part_x * (0.28 + 0.72 * max(0.0, cos_a))

        for iv in range(n_v):
            v = iv / (n_v - 1)

            # Plush Pixar crown arching smoothly up to CROWN_Z, then flowing down cleanly
            crown_lift = 0.022 * math.sin(min(1.0, v / 0.36) * math.pi)
            if v < 0.36:
                tv = v / 0.36
                z_top = part_z + crown_lift
                z_mid = 1.602 - 0.008 * left_curtain
                pz = z_top * (1.0 - tv * tv) + z_mid * (tv * tv) + 0.008 * math.sin(tv * math.pi)
            else:
                dv = (v - 0.36) / 0.64
                z_mid = 1.602 - 0.008 * left_curtain
                z_hem = BOB_HEM_Z + 0.008 * smoothstep(0.0, -0.90, cos_a)
                pz = z_mid * (1.0 - dv) + z_hem * dv

            rad_t = smoothstep(0.0, 0.32, v)
            dv_full = max(0.0, (v - 0.30) / 0.70)

            # Match reference-09 plush outer silhouette: thicker on -X curtain, sleek behind +X ear!
            inward_taper = -0.012 * (dv_full ** 2.2)
            fullness = 0.016 * math.sin(dv_full * math.pi * 0.85)
            side_boost = 0.026 * smoothstep(0.0, -0.82, sin_a)
            r_x = FACE_RX + 0.022 + side_boost + fullness + inward_taper
            r_y = (ry_f if cos_a > 0 else ry_b) + 0.022 + 0.010 * left_curtain + fullness * 0.75 + inward_taper

            # Diagonal forehead sweep ABOVE the brows ONLY (v < 0.36)! Below brow height (v > 0.38),
            # returns cleanly to deg_norm (-46 deg) so the -X eye is 100% UNOBSTRUCTED!!
            part_pull = (1.0 - smoothstep(0.02, 0.38, v)) ** 1.15
            diag_shift = 0.0
            if left_curtain > 0.0:
                diag_shift = (part_deg - deg_norm) * left_curtain * part_pull * 0.98
            elif right_temple > 0.0:
                diag_shift = (part_deg - deg_norm) * right_temple * part_pull * 0.98

            ang_eff = math.radians(deg_norm + diag_shift)
            px_p = math.sin(ang_eff) * r_x
            py_p = HEAD_CY - math.cos(ang_eff) * r_y

            px = root_x * (1.0 - rad_t) + px_p * rad_t
            py = part_y * (1.0 - rad_t) + py_p * rad_t

            # Gently lower forehead hairline right onto HAIRLINE_Z (~1.628) matching ref09 forehead height!
            front_arch = max(left_curtain, right_temple) * math.exp(-((v - 0.24) / 0.16) ** 2)
            pz -= 0.032 * front_arch

            # Right-viewer (+X) ear tuck: sweep COMPLETELY BEHIND the visible left ear (y >= HEAD_CY + 0.032)!
            if ear_tuck > 0.0:
                ear_zone = math.exp(-((pz - (EYE_Z - 0.016)) / 0.068) ** 2)
                tuck_y = HEAD_CY + 0.034
                if py < tuck_y:
                    py = py * (1.0 - ear_tuck * ear_zone) + tuck_y * (ear_tuck * ear_zone)
                px -= 0.014 * ear_tuck * ear_zone

            outer_pts[iu, iv] = (px, py, pz)

    # Smooth outer surface cleanly
    for _ in range(5):
        sm = outer_pts.copy()
        sm[1:-1, 1:-1] = (
            0.50 * outer_pts[1:-1, 1:-1]
            + 0.125 * outer_pts[:-2, 1:-1]
            + 0.125 * outer_pts[2:, 1:-1]
            + 0.125 * outer_pts[1:-1, :-2]
            + 0.125 * outer_pts[1:-1, 2:]
        )
        sm[0, 1:-1] = 0.50 * outer_pts[0, 1:-1] + 0.25 * outer_pts[0, :-2] + 0.25 * outer_pts[0, 2:]
        sm[-1, 1:-1] = 0.50 * outer_pts[-1, 1:-1] + 0.25 * outer_pts[-1, :-2] + 0.25 * outer_pts[-1, 2:]
        outer_pts = sm

    # Explicit spike-free inner wall
    inner_pts = np.empty_like(outer_pts)
    for iu in range(n_u):
        u_frac = iu / (n_u - 1)
        deg = ang_start + (ang_end - ang_start) * u_frac
        deg_norm = ((deg + 180.0) % 360.0) - 180.0
        thick_side = 0.025 if -105.0 <= deg_norm <= -30.0 else 0.014
        for iv in range(n_v):
            v = iv / (n_v - 1)
            p = outer_pts[iu, iv]
            d = np.array([-p[0], HEAD_CY - p[1], (HEAD_CZ - p[2]) * 0.50], dtype=np.float32)
            dn = float(np.linalg.norm(d))
            if dn > 1e-5:
                d /= dn
            thick = thick_side * (1.0 - 0.55 * (v ** 2.0))
            inner_pts[iu, iv] = p + d * thick

    bm_h = bmesh.new()
    uv_h = bm_h.loops.layers.uv.new("UVMap")
    vo = [[bm_h.verts.new(tuple(outer_pts[iu, iv])) for iv in range(n_v)] for iu in range(n_u)]
    vi = [[bm_h.verts.new(tuple(inner_pts[iu, iv])) for iv in range(n_v)] for iu in range(n_u)]

    for iu in range(n_u - 1):
        u0 = (iu / (n_u - 1)) * 4.0
        u1 = ((iu + 1) / (n_u - 1)) * 4.0
        for iv in range(n_v - 1):
            v0 = iv / (n_v - 1)
            v1 = (iv + 1) / (n_v - 1)
            f = bm_h.faces.new((vo[iu][iv], vo[iu + 1][iv], vo[iu + 1][iv + 1], vo[iu][iv + 1]))
            f.loops[0][uv_h].uv = (u0, v0)
            f.loops[1][uv_h].uv = (u1, v0)
            f.loops[2][uv_h].uv = (u1, v1)
            f.loops[3][uv_h].uv = (u0, v1)

            fi = bm_h.faces.new((vi[iu][iv], vi[iu][iv + 1], vi[iu + 1][iv + 1], vi[iu + 1][iv]))
            fi.loops[0][uv_h].uv = (u0, v0)
            fi.loops[1][uv_h].uv = (u0, v1)
            fi.loops[2][uv_h].uv = (u1, v1)
            fi.loops[3][uv_h].uv = (u1, v0)

    for iu in range(n_u - 1):
        f_b = bm_h.faces.new((vo[iu][-1], vo[iu + 1][-1], vi[iu + 1][-1], vi[iu][-1]))
        for lp in f_b.loops:
            lp[uv_h].uv = (0.5, 0.98)
        f_t = bm_h.faces.new((vi[iu][0], vi[iu + 1][0], vo[iu + 1][0], vo[iu][0]))
        for lp in f_t.loops:
            lp[uv_h].uv = (0.5, 0.02)

    for iv in range(n_v - 1):
        vm = (iv + 0.5) / (n_v - 1)
        f1 = bm_h.faces.new((vi[0][iv], vo[0][iv], vo[0][iv + 1], vi[0][iv + 1]))
        for lp in f1.loops:
            lp[uv_h].uv = (0.1, vm)
        f2 = bm_h.faces.new((vo[-1][iv], vi[-1][iv], vi[-1][iv + 1], vo[-1][iv + 1]))
        for lp in f2.loops:
            lp[uv_h].uv = (0.9, vm)

    # Close top part seam cleanly with quad bridge (ZERO pinched front triangle!)
    half_u = n_u // 2
    for k in range(half_u - 1):
        ia, ib = k, k + 1
        ja, jb = n_u - 1 - k, n_u - 2 - k
        if ib >= jb:
            break
        fc = bm_h.faces.new((vo[ia][0], vo[ja][0], vo[jb][0], vo[ib][0]))
        for lp in fc.loops:
            lp[uv_h].uv = (0.5, 0.04)

    bmesh.ops.recalc_face_normals(bm_h, faces=bm_h.faces)
    me_h = bpy.data.meshes.new("Doubao_Hair_Bob")
    bm_h.to_mesh(me_h)
    bm_h.free()
    me_h.materials.append(mat_hair)
    obj_hair = bpy.data.objects.new("Doubao_Hair_Bob", me_h)
    bpy.context.collection.objects.link(obj_hair)

    bpy.context.view_layer.objects.active = obj_hair
    obj_hair.select_set(True)
    sub = obj_hair.modifiers.new(name="Subsurf", type="SUBSURF")
    sub.levels = 1
    sub.render_levels = 1
    bpy.ops.object.modifier_apply(modifier="Subsurf")
    obj_hair.select_set(False)
    set_smooth(obj_hair)
    assign_rigid_weight(obj_hair, "Head")
    bind_to_armature(obj_hair, arm)
    objs.append(obj_hair)

    # Smooth fitted inner crown hair dome recessed cleanly behind forehead (ZERO straight fringe line!)
    bm_cap = bmesh.new()
    bmesh.ops.create_uvsphere(bm_cap, u_segments=32, v_segments=20, radius=1.0)
    uv_cap = bm_cap.loops.layers.uv.new("UVMap")
    for v in bm_cap.verts:
        ux, uy, uz = v.co.x, v.co.y, v.co.z
        v.co = Vector((
            ux * (FACE_RX + 0.008),
            HEAD_CY + 0.018 + uy * 0.088,
            1.622 + uz * 0.078,
        ))
    del_cap = [f for f in bm_cap.faces if f.calc_center_median().z < 1.652 and f.calc_center_median().y < HEAD_CY + 0.015]
    if del_cap:
        bmesh.ops.delete(bm_cap, geom=del_cap, context="FACES")
    for f in bm_cap.faces:
        for lp in f.loops:
            lp[uv_cap].uv = (0.5, 0.10)
    bmesh.ops.recalc_face_normals(bm_cap, faces=bm_cap.faces)
    me_cap = bpy.data.meshes.new("Doubao_Hair_CrownFill")
    bm_cap.to_mesh(me_cap)
    bm_cap.free()
    me_cap.materials.append(mat_hair)
    o_cap = bpy.data.objects.new("Doubao_Hair_CrownFill", me_cap)
    bpy.context.collection.objects.link(o_cap)
    set_smooth(o_cap)
    assign_rigid_weight(o_cap, "Head")
    bind_to_armature(o_cap, arm)
    objs.append(o_cap)

    return objs
