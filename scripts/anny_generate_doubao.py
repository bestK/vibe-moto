#!/usr/bin/env python3
"""Generate 09 Doubao high-resolution Anny base mesh (v2 benchmark), T-pose aligned
to rider-rig.blend, anatomical Grip.L / Grip.R finger morphs, 21-bone weights,
and 2K/1K RGB PBR textures (zero single-channel WebP issues).

Run with:
  /tmp/anny-venv/.venv/bin/python scripts/anny_generate_doubao.py --out-dir /tmp/doubao-anny
"""

from __future__ import annotations

import argparse
import json
import math
from pathlib import Path

import anny
import numpy as np
import roma
import scipy.ndimage as ndi
import scipy.sparse as sp
from scipy.sparse.csgraph import connected_components
import torch
from PIL import Image


BONES_21 = [
    "Root",
    "Hips",
    "Abdomen",
    "Torso",
    "Chest",
    "Neck",
    "Head",
    "Shoulder.L",
    "UpperArm.L",
    "LowerArm.L",
    "Hand.L",
    "Shoulder.R",
    "UpperArm.R",
    "LowerArm.R",
    "Hand.R",
    "UpperLeg.L",
    "LowerLeg.L",
    "Foot.L",
    "UpperLeg.R",
    "LowerLeg.R",
    "Foot.R",
]


def map_anny_bone_to_21(anny_name: str) -> str:
    if anny_name == "root":
        return "Root"
    if anny_name in ("pelvis.L", "pelvis.R", "spine05"):
        return "Hips"
    if anny_name in ("spine04", "spine03"):
        return "Abdomen"
    if anny_name == "spine02":
        return "Torso"
    if anny_name == "spine01":
        return "Chest"
    if anny_name in ("neck01", "neck02", "neck03"):
        return "Neck"
    if anny_name in ("head", "eye.L", "eye.R"):
        return "Head"
    for side in ("L", "R"):
        if anny_name in (f"clavicle.{side}", f"shoulder01.{side}"):
            return f"Shoulder.{side}"
        if anny_name in (f"upperarm01.{side}", f"upperarm02.{side}"):
            return f"UpperArm.{side}"
        if anny_name in (f"lowerarm01.{side}", f"lowerarm02.{side}"):
            return f"LowerArm.{side}"
        if anny_name == f"wrist.{side}" or (
            anny_name.startswith(("finger", "metacarpal")) and anny_name.endswith(f".{side}")
        ):
            return f"Hand.{side}"
        if anny_name in (f"upperleg01.{side}", f"upperleg02.{side}"):
            return f"UpperLeg.{side}"
        if anny_name in (f"lowerleg01.{side}", f"lowerleg02.{side}"):
            return f"LowerLeg.{side}"
        if anny_name == f"foot.{side}" or (anny_name.startswith("toe") and anny_name.endswith(f".{side}")):
            return f"Foot.{side}"
    return "Hips"


def make_pose_matrix_from_rotvecs(model, rotvecs: torch.Tensor) -> torch.Tensor:
    mats = torch.eye(4, dtype=rotvecs.dtype, device=rotvecs.device)[None, None].repeat(
        rotvecs.shape[0], rotvecs.shape[1], 1, 1
    )
    mats[:, :, :3, :3] = roma.rotvec_to_rotmat(rotvecs)
    return mats


def solve_tpose(model, phenotype_kwargs, local_changes, facial_actions):
    """Differentiably solve clean T-pose matching rider-rig.blend arms & legs while preserving anatomy."""
    j_idx = {name: i for i, name in enumerate(model.bone_labels)}

    with torch.no_grad():
        rest_out = model(
            phenotype_kwargs=phenotype_kwargs,
            local_changes_kwargs=local_changes,
            facial_actions=facial_actions,
        )
        rv = rest_out["vertices"][0].numpy()
        rbh = rest_out["rest_bone_heads"][0].numpy()

    z_min = float(rv[:, 2].min())
    sh_z = float(rbh[j_idx["upperarm01.L"], 2]) - z_min
    scale = 1.374 / sh_z
    # Align hips/head Y center closely to rider-rig (-0.041)
    head_y = float(rbh[j_idx["head"], 1]) * scale
    trans = torch.tensor([0.0, -0.052 - head_y, -z_min * scale], dtype=torch.float32)

    opt_bones = [
        "clavicle.L", "upperarm01.L", "upperarm02.L", "lowerarm01.L", "lowerarm02.L", "wrist.L",
        "upperleg01.L", "lowerleg01.L", "foot.L",
    ]
    raw_params = torch.nn.Parameter(torch.zeros((len(opt_bones), 3), dtype=torch.float32))
    optimizer = torch.optim.Adam([raw_params], lr=0.08)

    for _ in range(160):
        optimizer.zero_grad()
        rotvecs = torch.zeros((1, model.bone_count, 3), dtype=torch.float32)
        for k, bname in enumerate(opt_bones):
            rv_l = raw_params[k]
            rotvecs[0, j_idx[bname]] = rv_l
            bname_r = bname.replace(".L", ".R")
            rotvecs[0, j_idx[bname_r]] = torch.stack([rv_l[0], -rv_l[1], -rv_l[2]])

        pose_mats = make_pose_matrix_from_rotvecs(model, rotvecs)
        out = model(
            pose_parameters=pose_mats,
            phenotype_kwargs=phenotype_kwargs,
            local_changes_kwargs=local_changes,
            facial_actions=facial_actions,
        )
        bp = out["bone_poses"][0]
        pts = bp[:, :3, 3] * scale + trans

        p_sh = pts[j_idx["upperarm01.L"]]
        p_el = pts[j_idx["lowerarm01.L"]]
        p_wr = pts[j_idx["wrist.L"]]
        p_f3_tip = pts[j_idx["finger3-3.L"]]
        p_f2 = pts[j_idx["finger2-1.L"]]
        p_f5 = pts[j_idx["finger5-1.L"]]

        u_dir = (p_el - p_sh) / (torch.norm(p_el - p_sh) + 1e-6)
        f_dir = (p_wr - p_el) / (torch.norm(p_wr - p_el) + 1e-6)
        h_dir = (p_f3_tip - p_wr) / (torch.norm(p_f3_tip - p_wr) + 1e-6)
        hand_width_vec = (p_f2 - p_f5) / (torch.norm(p_f2 - p_f5) + 1e-6)

        x_axis = torch.tensor([1.0, 0.0, 0.0])
        y_fwd = torch.tensor([0.0, -1.0, 0.0])

        loss_arm = (
            6.0 * ((u_dir - x_axis) ** 2).sum()
            + 6.0 * ((f_dir - x_axis) ** 2).sum()
            + 4.0 * ((h_dir - x_axis) ** 2).sum()
            + 3.0 * ((hand_width_vec - y_fwd) ** 2).sum()
            + 2.0 * (p_sh[2] - 1.374) ** 2
            + 1.5 * (p_wr[2] - 1.374) ** 2
            + 1.5 * (p_wr[1] - (-0.062)) ** 2
        )

        p_hip = pts[j_idx["upperleg01.L"]]
        p_kn = pts[j_idx["lowerleg01.L"]]
        p_an = pts[j_idx["foot.L"]]
        p_toe = pts[j_idx["toe2-2.L"]]
        thigh_dir = (p_kn - p_hip) / (torch.norm(p_kn - p_hip) + 1e-6)
        shin_dir = (p_an - p_kn) / (torch.norm(p_an - p_kn) + 1e-6)
        foot_dir = (p_toe - p_an) / (torch.norm(p_toe - p_an) + 1e-6)
        down_axis = torch.tensor([0.0, 0.0, -1.0])

        loss_leg = (
            4.0 * ((thigh_dir - down_axis) ** 2).sum()
            + 4.0 * ((shin_dir - down_axis) ** 2).sum()
            + 2.0 * (foot_dir[0] ** 2 + (foot_dir[1] + 0.96) ** 2)
            + 1.0 * (p_an[0] - 0.112) ** 2
        )

        loss = loss_arm + loss_leg + 0.03 * (raw_params ** 2).sum()
        loss.backward()
        optimizer.step()

    with torch.no_grad():
        rotvecs = torch.zeros((1, model.bone_count, 3), dtype=torch.float32)
        for k, bname in enumerate(opt_bones):
            rv_l = raw_params[k]
            rotvecs[0, j_idx[bname]] = rv_l
            bname_r = bname.replace(".L", ".R")
            rotvecs[0, j_idx[bname_r]] = torch.stack([rv_l[0], -rv_l[1], -rv_l[2]])

        pose_mats = make_pose_matrix_from_rotvecs(model, rotvecs)
        out = model(
            pose_parameters=pose_mats,
            phenotype_kwargs=phenotype_kwargs,
            local_changes_kwargs=local_changes,
            facial_actions=facial_actions,
        )
        v_tpose = out["vertices"][0].numpy() * scale + trans.numpy()
        z_shift = -float(v_tpose[:, 2].min())
        v_tpose[:, 2] += z_shift
        trans_final = trans.numpy() + np.array([0.0, 0.0, z_shift], dtype=np.float32)
        bp_tpose = out["bone_poses"][0].numpy()
        bh_tpose = bp_tpose[:, :3, 3] * scale + trans_final

    return rotvecs.detach(), scale, trans_final, v_tpose, bh_tpose, bp_tpose


def build_grip_pose(model, base_rotvecs, scale, trans_final, side: str, phenotype_kwargs, local_changes, facial_actions):
    j_idx = {name: i for i, name in enumerate(model.bone_labels)}
    finger_bones = [
        f"finger2-1.{side}", f"finger2-2.{side}", f"finger2-3.{side}",
        f"finger3-1.{side}", f"finger3-2.{side}", f"finger3-3.{side}",
        f"finger4-1.{side}", f"finger4-2.{side}", f"finger4-3.{side}",
        f"finger5-1.{side}", f"finger5-2.{side}", f"finger5-3.{side}",
        f"finger1-1.{side}", f"finger1-2.{side}", f"finger1-3.{side}",
    ]
    f_params = torch.nn.Parameter(torch.zeros((len(finger_bones), 3), dtype=torch.float32))
    opt = torch.optim.Adam([f_params], lr=0.12)
    sgn = 1.0 if side == "L" else -1.0

    with torch.no_grad():
        base_out = model(
            pose_parameters=make_pose_matrix_from_rotvecs(model, base_rotvecs),
            phenotype_kwargs=phenotype_kwargs,
            local_changes_kwargs=local_changes,
            facial_actions=facial_actions,
        )
        base_pts = base_out["bone_poses"][0, :, :3, 3] * scale + torch.tensor(trans_final)
        p_wr0 = base_pts[j_idx[f"wrist.{side}"]].clone()
        p_k3 = base_pts[j_idx[f"finger3-1.{side}"]].clone()
        grip_center = 0.45 * p_wr0 + 0.55 * p_k3 + torch.tensor([0.0, 0.0, -0.028])

    for _ in range(90):
        opt.zero_grad()
        rv = base_rotvecs.clone()
        for k, bn in enumerate(finger_bones):
            rv[0, j_idx[bn]] = rv[0, j_idx[bn]] + f_params[k]
        out = model(
            pose_parameters=make_pose_matrix_from_rotvecs(model, rv),
            phenotype_kwargs=phenotype_kwargs,
            local_changes_kwargs=local_changes,
            facial_actions=facial_actions,
        )
        pts = out["bone_poses"][0, :, :3, 3] * scale + torch.tensor(trans_final)

        loss = torch.tensor(0.0)
        for fi in (2, 3, 4, 5):
            p1 = pts[j_idx[f"finger{fi}-1.{side}"]]
            p2 = pts[j_idx[f"finger{fi}-2.{side}"]]
            p3 = pts[j_idx[f"finger{fi}-3.{side}"]]
            d12 = (p2 - p1) / (torch.norm(p2 - p1) + 1e-6)
            d23 = (p3 - p2) / (torch.norm(p3 - p2) + 1e-6)
            t12 = torch.tensor([0.25 * sgn, 0.0, -0.96])
            t23 = torch.tensor([-0.75 * sgn, 0.0, -0.66])
            loss = loss + ((d12 - t12) ** 2).sum() + ((d23 - t23) ** 2).sum()
            loss = loss + 3.0 * ((p3[2] - (grip_center[2] - 0.014)) ** 2)

        pt2 = pts[j_idx[f"finger1-2.{side}"]]
        pt3 = pts[j_idx[f"finger1-3.{side}"]]
        dt23 = (pt3 - pt2) / (torch.norm(pt3 - pt2) + 1e-6)
        tt = torch.tensor([0.35 * sgn, 0.45, -0.82])
        loss = loss + ((dt23 - tt) ** 2).sum() + 0.02 * (f_params ** 2).sum()
        loss.backward()
        opt.step()

    with torch.no_grad():
        rv = base_rotvecs.clone()
        for k, bn in enumerate(finger_bones):
            rv[0, j_idx[bn]] = rv[0, j_idx[bn]] + f_params[k]
        out = model(
            pose_parameters=make_pose_matrix_from_rotvecs(model, rv),
            phenotype_kwargs=phenotype_kwargs,
            local_changes_kwargs=local_changes,
            facial_actions=facial_actions,
        )
        v_grip = out["vertices"][0].numpy() * scale + trans_final
    return v_grip


def rasterize_uv_position_map(verts: np.ndarray, faces: np.ndarray, uvs: np.ndarray, face_uvs: np.ndarray, size: int = 1024):
    pos_map = np.zeros((size, size, 3), dtype=np.float32)
    mask = np.zeros((size, size), dtype=bool)

    t0 = np.stack([faces[:, 0], faces[:, 1], faces[:, 2]], axis=1)
    t1 = np.stack([faces[:, 0], faces[:, 2], faces[:, 3]], axis=1)
    tris = np.concatenate([t0, t1], axis=0)

    tu0 = np.stack([face_uvs[:, 0], face_uvs[:, 1], face_uvs[:, 2]], axis=1)
    tu1 = np.stack([face_uvs[:, 0], face_uvs[:, 2], face_uvs[:, 3]], axis=1)
    tri_uvs = np.concatenate([tu0, tu1], axis=0)

    uv_px = np.empty_like(uvs)
    uv_px[:, 0] = uvs[:, 0] * (size - 1)
    uv_px[:, 1] = (1.0 - uvs[:, 1]) * (size - 1)

    p0 = uv_px[tri_uvs[:, 0]]
    p1 = uv_px[tri_uvs[:, 1]]
    p2 = uv_px[tri_uvs[:, 2]]
    v0 = verts[tris[:, 0]]
    v1 = verts[tris[:, 1]]
    v2 = verts[tris[:, 2]]

    x_min = np.maximum(0, np.floor(np.minimum(np.minimum(p0[:, 0], p1[:, 0]), p2[:, 0])).astype(np.int32))
    x_max = np.minimum(size - 1, np.ceil(np.maximum(np.maximum(p0[:, 0], p1[:, 0]), p2[:, 0])).astype(np.int32))
    y_min = np.maximum(0, np.floor(np.minimum(np.minimum(p0[:, 1], p1[:, 1]), p2[:, 1])).astype(np.int32))
    y_max = np.minimum(size - 1, np.ceil(np.maximum(np.maximum(p0[:, 1], p1[:, 1]), p2[:, 1])).astype(np.int32))

    denom = (p1[:, 1] - p2[:, 1]) * (p0[:, 0] - p2[:, 0]) + (p2[:, 0] - p1[:, 0]) * (p0[:, 1] - p2[:, 1])

    for i in range(len(tris)):
        d = denom[i]
        if abs(d) < 1e-6:
            continue
        x0, x1, y0, y1 = x_min[i], x_max[i], y_min[i], y_max[i]
        if x1 < x0 or y1 < y0:
            continue
        xs = np.arange(x0, x1 + 1, dtype=np.float32)
        ys = np.arange(y0, y1 + 1, dtype=np.float32)
        gx, gy = np.meshgrid(xs, ys)
        w0 = ((p1[i, 1] - p2[i, 1]) * (gx - p2[i, 0]) + (p2[i, 0] - p1[i, 0]) * (gy - p2[i, 1])) / d
        w1 = ((p2[i, 1] - p0[i, 1]) * (gx - p2[i, 0]) + (p0[i, 0] - p2[i, 0]) * (gy - p2[i, 1])) / d
        w2 = 1.0 - w0 - w1
        inside = (w0 >= -0.02) & (w1 >= -0.02) & (w2 >= -0.02)
        if not np.any(inside):
            continue
        iy, ix = np.where(inside)
        py = y0 + iy
        px = x0 + ix
        pos_map[py, px] = (
            w0[iy, ix][:, None] * v0[i] + w1[iy, ix][:, None] * v1[i] + w2[iy, ix][:, None] * v2[i]
        )
        mask[py, px] = True

    return pos_map, mask


def smoothstep_np(e0: float, e1: float, x: np.ndarray) -> np.ndarray:
    t = np.clip((x - e0) / (e1 - e0 + 1e-8), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def dilate_rgb(img: np.ndarray, mask: np.ndarray, iters: int = 12) -> np.ndarray:
    out = img.copy()
    m = mask.copy()
    for _ in range(iters):
        dil = ndi.binary_dilation(m)
        ring = dil & (~m)
        if not np.any(ring):
            break
        for c in range(out.shape[2]):
            num = ndi.uniform_filter(np.where(m, out[:, :, c], 0.0), size=3, mode="nearest")
            den = ndi.uniform_filter(m.astype(np.float32), size=3, mode="nearest")
            out[:, :, c] = np.where(ring & (den > 1e-5), num / np.maximum(den, 1e-5), out[:, :, c])
        m = dil
    return out


def height_to_normal_rgb(h: np.ndarray, strength: float = 2.0) -> np.ndarray:
    """Convert 2D heightfield (0..1) into tangent-space RGB normal map (0..1) — WebP compatible!"""
    gy, gx = np.gradient(h)
    nx = -gx * strength
    ny = gy * strength
    nz = np.ones_like(h)
    norm = np.sqrt(nx * nx + ny * ny + nz * nz) + 1e-6
    return np.stack([nx / norm * 0.5 + 0.5, ny / norm * 0.5 + 0.5, nz / norm * 0.5 + 0.5], axis=2)


def generate_textures(out_dir: Path, verts: np.ndarray, faces_body: np.ndarray, uvs: np.ndarray, fuvs_body: np.ndarray, lm: dict):
    size = 1024
    pos_map, mask = rasterize_uv_position_map(verts, faces_body, uvs, fuvs_body, size=size)

    px = pos_map[:, :, 0]
    py = pos_map[:, :, 1]
    pz = pos_map[:, :, 2]

    eye_l = np.array(lm["eye.L"], dtype=np.float32)
    eye_r = np.array(lm["eye.R"], dtype=np.float32)
    eye_z = 0.5 * (eye_l[2] + eye_r[2])
    eye_y = 0.5 * (eye_l[1] + eye_r[1])
    eye_x = 0.5 * (abs(eye_l[0]) + abs(eye_r[0]))
    mouth_c = np.array(lm["mouth_center"], dtype=np.float32)
    nose_tip = np.array(lm["nose_tip"], dtype=np.float32)
    head_c = np.array(lm["head"], dtype=np.float32)

    # Healthy warm peach-ivory East Asian complexion (warmer & more luminous than v1!)
    base_skin = np.array([0.96, 0.80, 0.70], dtype=np.float32)
    albedo = np.broadcast_to(base_skin, (size, size, 3)).copy()
    roughness = np.full((size, size), 0.56, dtype=np.float32)

    rng = np.random.default_rng(42)
    noise_lo = ndi.gaussian_filter(rng.standard_normal((size, size)).astype(np.float32), sigma=18.0)
    noise_lo /= (np.std(noise_lo) + 1e-6)
    noise_hi = ndi.gaussian_filter(rng.standard_normal((size, size)).astype(np.float32), sigma=2.0)
    noise_hi /= (np.std(noise_hi) + 1e-6)
    albedo[:, :, 0] += 0.008 * noise_lo + 0.004 * noise_hi
    albedo[:, :, 1] += 0.007 * noise_lo + 0.003 * noise_hi
    albedo[:, :, 2] += 0.006 * noise_lo + 0.003 * noise_hi
    roughness += 0.022 * noise_hi

    front_face = smoothstep_np(head_c[1] + 0.01, eye_y - 0.004, py) * smoothstep_np(head_c[2] - 0.14, head_c[2] - 0.06, pz)

    # 1. Soft rosy-peach cheek blush directly below eyes (signature Doubao charm!)
    blush_color = np.array([0.94, 0.54, 0.49], dtype=np.float32)
    blush_m = np.zeros((size, size), dtype=np.float32)
    for sx in (-1.0, 1.0):
        cx = sx * (eye_x + 0.007)
        cz = eye_z - 0.024
        d2 = ((px - cx) / 0.029) ** 2 + ((pz - cz) / 0.017) ** 2
        blush_m = np.maximum(blush_m, np.exp(-0.5 * d2))
    blush_w = 0.46 * blush_m * front_face
    albedo = albedo * (1.0 - blush_w[:, :, None]) + blush_color[None, None, :] * blush_w[:, :, None]

    # 2. Delicate warm subsurface blush on nose tip & ears
    nose_d2 = ((px - nose_tip[0]) / 0.015) ** 2 + ((pz - (nose_tip[2] - 0.002)) / 0.013) ** 2 + ((py - nose_tip[1]) / 0.022) ** 2
    nose_w = 0.15 * np.exp(-0.5 * nose_d2) * front_face
    albedo = albedo * (1.0 - nose_w[:, :, None]) + np.array([0.95, 0.69, 0.61])[None, None, :] * nose_w[:, :, None]
    for sx in (-1.0, 1.0):
        nd2 = ((px - sx * 0.0070) / 0.0038) ** 2 + ((pz - (nose_tip[2] - 0.0085)) / 0.0028) ** 2 + ((py - (nose_tip[1] + 0.009)) / 0.010) ** 2
        nw = 0.28 * np.exp(-0.5 * nd2) * front_face
        albedo = albedo * (1.0 - nw[:, :, None]) + np.array([0.62, 0.40, 0.34])[None, None, :] * nw[:, :, None]

    # 3. Precisely contoured soft coral-peach lips (both upper AND lower lip!)
    lip_dx = (px - mouth_c[0]) / 0.0215
    smile_curve = 0.0028 * (lip_dx ** 2)
    lip_z0 = mouth_c[2] - 0.0052 + smile_curve
    bow = 1.0 - 0.20 * np.exp(-((px / 0.0052) ** 2))
    lip_up = np.exp(-0.5 * ((lip_dx * 1.02) ** 2 + (np.maximum(0.0, pz - lip_z0) / (0.0062 * bow)) ** 2) * 1.50)
    lip_lo = np.exp(-0.5 * ((lip_dx * 1.08) ** 2 + (np.maximum(0.0, lip_z0 - pz) / 0.0085) ** 2) * 1.40)
    lip_m = np.where(pz >= lip_z0, lip_up, lip_lo)
    lip_m = smoothstep_np(0.32, 0.68, lip_m) * smoothstep_np(mouth_c[1] + 0.025, mouth_c[1] - 0.001, py)
    lip_color = np.array([0.89, 0.48, 0.39], dtype=np.float32)
    albedo = albedo * (1.0 - 0.74 * lip_m[:, :, None]) + lip_color[None, None, :] * (0.74 * lip_m[:, :, None])
    seam_m = np.exp(-0.5 * (((pz - lip_z0) / 0.0013) ** 2)) * smoothstep_np(1.02, 0.22, np.abs(lip_dx)) * smoothstep_np(mouth_c[1] + 0.022, mouth_c[1] - 0.001, py)
    albedo = albedo * (1.0 - 0.34 * seam_m[:, :, None]) + np.array([0.48, 0.22, 0.18])[None, None, :] * (0.34 * seam_m[:, :, None])
    roughness = roughness * (1.0 - lip_m) + 0.28 * lip_m

    # 4. Subtle upper lash-line eyeliner (NO duplicated brow painted on skin — 3D brows handle brows cleanly!)
    for sx in (-1.0, 1.0):
        ex = (px - sx * eye_x) / 0.0175
        lid_z = eye_z + 0.0078 * np.sqrt(np.clip(1.0 - np.minimum(ex ** 2, 1.0), 0.0, 1.0)) + 0.0014
        lid_m = np.exp(-0.5 * (((pz - lid_z) / 0.0022) ** 2)) * smoothstep_np(1.18, 0.45, np.abs(ex)) * front_face
        albedo = albedo * (1.0 - 0.62 * lid_m[:, :, None]) + np.array([0.09, 0.055, 0.045])[None, None, :] * (0.62 * lid_m[:, :, None])
        # Soft peach-rose lower lash aegyo-sal warmth
        low_z = eye_z - 0.0095
        low_m = np.exp(-0.5 * (((pz - low_z) / 0.0038) ** 2 + (ex / 1.1) ** 2)) * front_face
        albedo = albedo * (1.0 - 0.14 * low_m[:, :, None]) + np.array([0.84, 0.56, 0.50])[None, None, :] * (0.14 * low_m[:, :, None])

    # 5. Subtle warm ambient shading on neck hollow & under chin (NO dark scalp patch on forehead!)
    chin_sh = np.exp(-0.5 * ((px / 0.055) ** 2 + ((pz - (head_c[2] - 0.115)) / 0.032) ** 2)) * smoothstep_np(head_c[1] + 0.01, head_c[1] - 0.055, py)
    albedo *= (1.0 - 0.07 * chin_sh[:, :, None])
    # Keep forehead completely clean skin — only darken deep back/top scalp well under the hair dome
    scalp_back = smoothstep_np(head_c[1] + 0.005, head_c[1] + 0.050, py) * smoothstep_np(head_c[2] - 0.03, head_c[2] + 0.04, pz)
    scalp_top = smoothstep_np(eye_z + 0.088, eye_z + 0.115, pz) * smoothstep_np(eye_y + 0.035, head_c[1] + 0.020, py)
    under_hair = np.clip(np.maximum(scalp_back, scalp_top), 0.0, 1.0)
    hair_root = np.array([0.19, 0.125, 0.098], dtype=np.float32)
    albedo = albedo * (1.0 - 0.78 * under_hair[:, :, None]) + hair_root[None, None, :] * (0.78 * under_hair[:, :, None])

    albedo = dilate_rgb(np.clip(albedo, 0.0, 1.0), mask, iters=14)
    rough_rgb = dilate_rgb(np.repeat(np.clip(roughness, 0.22, 0.90)[:, :, None], 3, axis=2), mask, iters=14)

    skin_albedo_path = out_dir / "doubao_skin_albedo.png"
    skin_rough_path = out_dir / "doubao_skin_roughness.png"
    Image.fromarray((albedo * 255).astype(np.uint8), mode="RGB").save(skin_albedo_path)
    # Save roughness as RGB so Blender WebP glTF export never rejects 1-channel images!
    Image.fromarray((rough_rgb * 255).astype(np.uint8), mode="RGB").save(skin_rough_path)

    # --- 1024x1024 Deep Glossy Chocolate-Brown Eyeball (exact reference-09.png sparkle!) ---
    es = 1024
    yy, xx = np.mgrid[0:es, 0:es].astype(np.float32) / (es - 1)
    dx = xx - 0.5
    dy = yy - 0.5
    rr = np.sqrt(dx * dx + dy * dy)
    ang = np.arctan2(dy, dx)

    eye_img = np.zeros((es, es, 3), dtype=np.float32)
    sclera = np.array([0.985, 0.975, 0.968], dtype=np.float32)
    sclera_edge = np.array([0.91, 0.86, 0.84], dtype=np.float32)
    s_t = smoothstep_np(0.26, 0.50, rr)
    eye_img[:] = sclera * (1.0 - s_t[:, :, None]) + sclera_edge * s_t[:, :, None]

    # Large, deep warm chocolate-espresso iris (fills eye naturally like reference-09.png!)
    iris_r = 0.295
    pupil_r = 0.145
    in_iris = smoothstep_np(iris_r + 0.010, iris_r - 0.008, rr)
    rad_t = np.clip((rr - pupil_r) / (iris_r - pupil_r), 0.0, 1.0)
    fibers = (
        0.5
        + 0.22 * np.sin(ang * 36.0 + rr * 18.0)
        + 0.14 * np.sin(ang * 79.0 - rr * 24.0)
        + 0.08 * np.cos(ang * 131.0)
    )
    iris_inner = np.array([0.28, 0.145, 0.090], dtype=np.float32)
    iris_mid = np.array([0.165, 0.082, 0.050], dtype=np.float32)
    iris_limbal = np.array([0.055, 0.030, 0.020], dtype=np.float32)
    lower_glow = np.exp(-0.5 * ((dx / 0.14) ** 2 + ((dy - 0.11) / 0.09) ** 2))
    iris_col = (
        iris_inner * (1.0 - rad_t[:, :, None])
        + iris_mid * rad_t[:, :, None]
        + np.array([0.055, 0.030, 0.018]) * (fibers[:, :, None] - 0.5)
        + np.array([0.14, 0.075, 0.040]) * lower_glow[:, :, None]
    )
    limbal_w = smoothstep_np(0.74, 0.98, rad_t)
    iris_col = iris_col * (1.0 - limbal_w[:, :, None]) + iris_limbal * limbal_w[:, :, None]
    top_sh = smoothstep_np(-0.02, -0.24, dy)
    iris_col *= (1.0 - 0.30 * top_sh[:, :, None])

    eye_img = eye_img * (1.0 - in_iris[:, :, None]) + iris_col * in_iris[:, :, None]

    # Deep dark pupil
    in_pupil = smoothstep_np(pupil_r + 0.012, pupil_r - 0.010, rr)
    eye_img = eye_img * (1.0 - in_pupil[:, :, None]) + np.array([0.022, 0.015, 0.013]) * in_pupil[:, :, None]

    # Clean, smooth white catchlight highlights (upper-left primary + tiny lower-right reflection!)
    c1 = smoothstep_np(0.058, 0.042, np.sqrt((dx + 0.088) ** 2 + (dy + 0.072) ** 2))
    c2 = 0.80 * smoothstep_np(0.024, 0.014, np.sqrt((dx - 0.092) ** 2 + (dy - 0.085) ** 2))
    catch = np.clip(c1 + c2, 0.0, 1.0)
    eye_img = eye_img * (1.0 - catch[:, :, None]) + np.array([1.0, 0.995, 0.99]) * catch[:, :, None]

    iris_path = out_dir / "doubao_iris.png"
    Image.fromarray((np.clip(eye_img, 0, 1) * 255).astype(np.uint8), mode="RGB").save(iris_path)

    # --- 512x512 Silky Warm Dark-Brown Hair Strand Texture (Albedo + RGB Normal!) ---
    hs = 512
    hy, hx = np.mgrid[0:hs, 0:hs].astype(np.float32) / (hs - 1)
    strand_waves = (
        0.5
        + 0.22 * np.sin(hx * 2 * math.pi * 64.0)
        + 0.16 * np.sin(hx * 2 * math.pi * 137.0 + 1.1)
        + 0.12 * np.cos(hx * 2 * math.pi * 241.0 + hy * 3.0)
    )
    root_dark = smoothstep_np(0.0, 0.16, hy)
    halo_band = np.exp(-0.5 * (((hy - 0.28) / 0.14) ** 2)) * (0.65 + 0.35 * strand_waves)
    base_hair = np.array([0.235, 0.155, 0.125], dtype=np.float32)
    hi_hair = np.array([0.36, 0.245, 0.195], dtype=np.float32)
    hair_img = (
        base_hair[None, None, :] * (0.76 + 0.24 * root_dark[:, :, None]) * (0.90 + 0.20 * strand_waves[:, :, None])
        + (hi_hair - base_hair)[None, None, :] * (0.42 * halo_band[:, :, None])
    )
    hair_nrm = height_to_normal_rgb(strand_waves, strength=1.4)
    hair_path = out_dir / "doubao_hair_albedo.png"
    hair_nrm_path = out_dir / "doubao_hair_normal.png"
    Image.fromarray((np.clip(hair_img, 0, 1) * 255).astype(np.uint8), mode="RGB").save(hair_path)
    Image.fromarray((np.clip(hair_nrm, 0, 1) * 255).astype(np.uint8), mode="RGB").save(hair_nrm_path)

    # --- 512x512 Fine Charcoal Knit Cardigan Texture (Albedo + RGB Normal!) ---
    ks = 512
    ky, kx = np.mgrid[0:ks, 0:ks].astype(np.float32) / (ks - 1)
    rib_x = np.sin(kx * 2 * math.pi * 56.0)
    stitch_y = np.sin(ky * 2 * math.pi * 72.0 + 0.55 * np.abs(rib_x))
    weave = 0.5 + 0.26 * rib_x + 0.24 * stitch_y
    heather = ndi.gaussian_filter(rng.standard_normal((ks, ks)).astype(np.float32), sigma=1.4)
    heather = np.clip(0.5 + 0.07 * heather, 0.0, 1.0)
    knit_base = np.array([0.14, 0.148, 0.165], dtype=np.float32)
    knit_img = knit_base[None, None, :] * (0.82 + 0.30 * weave[:, :, None]) * (0.90 + 0.20 * heather[:, :, None])
    knit_nrm = height_to_normal_rgb(weave, strength=1.8)
    knit_albedo_path = out_dir / "doubao_knit_albedo.png"
    knit_nrm_path = out_dir / "doubao_knit_normal.png"
    Image.fromarray((np.clip(knit_img, 0, 1) * 255).astype(np.uint8), mode="RGB").save(knit_albedo_path)
    Image.fromarray((np.clip(knit_nrm, 0, 1) * 255).astype(np.uint8), mode="RGB").save(knit_nrm_path)

    return {
        "skin_albedo": str(skin_albedo_path),
        "skin_roughness": str(skin_rough_path),
        "iris": str(iris_path),
        "hair_albedo": str(hair_path),
        "hair_normal": str(hair_nrm_path),
        "knit_albedo": str(knit_albedo_path),
        "knit_normal": str(knit_nrm_path),
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out-dir", type=Path, default=Path("/tmp/doubao-anny"))
    args = ap.parse_args()
    args.out_dir.mkdir(parents=True, exist_ok=True)

    model = anny.Anny(
        topology="anny-quads",
        local_changes="default",
        facial_actions="all",
        phenotypes="all",
    ).to(dtype=torch.float32)

    phenotype_kwargs = {
        "gender": 1.0,
        "age": 0.59,
        "asian": 1.0,
        "caucasian": 0.0,
        "african": 0.0,
        "weight": 0.33,
        "muscle": 0.22,
        "height": 0.53,
        "proportions": 0.48,
        "cupsize": 0.40,
        "firmness": 0.68,
    }

    # Refined pretty young East Asian features echoing reference-09.png!
    local_changes = {
        "l-eye-scale-incr": 0.62,
        "r-eye-scale-incr": 0.62,
        "l-eye-height1-incr": 0.50,
        "r-eye-height1-incr": 0.50,
        "l-eye-height2-incr": 0.50,
        "r-eye-height2-incr": 0.50,
        "l-eye-height3-incr": 0.35,
        "r-eye-height3-incr": 0.35,
        "l-cheek-volume-incr": 0.16,
        "r-cheek-volume-incr": 0.16,
        "l-cheek-bones-incr": -0.15,
        "r-cheek-bones-incr": -0.15,
        "chin-width-incr": -0.35,
        "chin-height-incr": -0.18,
        "chin-prominent-incr": -0.12,
        "nose-width1-incr": -0.32,
        "nose-width2-incr": -0.35,
        "nose-width3-incr": -0.30,
        "nose-point-width-incr": -0.32,
        "nose-nostrils-width-incr": -0.28,
        "nose-scale-depth-incr": -0.16,
        "nose-point-up": 0.16,
        "mouth-angles-up": 0.36,
        "mouth-upperlip-volume-incr": 0.10,
        "mouth-lowerlip-volume-incr": 0.14,
        "mouth-scale-horiz-incr": -0.10,
        "measure-neck-circ-incr": -0.16,
        "neck-scale-horiz-incr": -0.12,
        "l-ear-flap-incr": 0.22,
        "r-ear-flap-incr": 0.22,
    }

    facial_actions = {
        "mouthSmileLeft": 0.38,
        "mouthSmileRight": 0.38,
        "cheekSquintLeft": 0.16,
        "cheekSquintRight": 0.16,
        "eyeWideLeft": 0.22,
        "eyeWideRight": 0.22,
    }

    rotvecs, scale, trans_final, v_tpose, bh_tpose, bp_tpose = solve_tpose(
        model, phenotype_kwargs, local_changes, facial_actions
    )
    v_grip_l = build_grip_pose(model, rotvecs, scale, trans_final, "L", phenotype_kwargs, local_changes, facial_actions)
    v_grip_r = build_grip_pose(model, rotvecs, scale, trans_final, "R", phenotype_kwargs, local_changes, facial_actions)

    # Exact joint-anchored alignment to rider-rig.blend pivots so elbows, wrists, hips, knees, ankles
    # bend at the EXACT game bone pivots (zero bicep-bending / thigh-pinching / handlebar overshoot!).
    j_idx = {name: i for i, name in enumerate(model.bone_labels)}
    v_bi = model.vertex_bone_indices.detach().numpy()
    v_bw = model.vertex_bone_weights.detach().numpy()
    b21_idx = {n: i for i, n in enumerate(BONES_21)}
    anny_to_21 = np.array([b21_idx[map_anny_bone_to_21(bn)] for bn in model.bone_labels], dtype=np.int32)
    weights_21 = np.zeros((len(v_tpose), len(BONES_21)), dtype=np.float32)
    for k in range(v_bi.shape[1]):
        mapped = anny_to_21[v_bi[:, k]]
        np.add.at(weights_21, (np.arange(len(v_tpose)), mapped), v_bw[:, k])
    w_sum = weights_21.sum(axis=1, keepdims=True)
    weights_21 = np.where(w_sum > 1e-6, weights_21 / np.maximum(w_sum, 1e-6), 0.0)

    def align_to_rig_pivots(pts_in: np.ndarray, bh_in: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        pts = pts_in.copy()
        bh = bh_in.copy()

        # Source Anny landmarks
        sh_x0 = float(abs(bh[j_idx["upperarm01.L"], 0]))
        el_x0 = float(abs(bh[j_idx["lowerarm01.L"], 0]))
        wr_x0 = float(abs(bh[j_idx["wrist.L"], 0]))
        sh_y0 = float(bh[j_idx["upperarm01.L"], 1])
        sh_z0 = float(bh[j_idx["upperarm01.L"], 2])

        hip_z0 = float(bh[j_idx["upperleg01.L"], 2])
        kn_z0 = float(bh[j_idx["lowerleg01.L"], 2])
        an_z0 = float(bh[j_idx["foot.L"], 2])
        leg_x0 = float(abs(bh[j_idx["lowerleg01.L"], 0]))
        leg_y0 = float(bh[j_idx["lowerleg01.L"], 1])

        # Target rider-rig.blend pivots
        sh_x1, el_x1, wr_x1 = 0.146, 0.321, 0.544
        sh_y1, sh_z1 = -0.057, 1.374
        hip_z1, kn_z1, an_z1 = 0.925, 0.512, 0.068
        leg_x1, leg_y1 = 0.116, -0.062

        # Compute smooth per-vertex offsets (and same function for bone heads!)
        def warp_points(arr: np.ndarray, is_arm_w: np.ndarray, is_leg_w: np.ndarray) -> np.ndarray:
            out = arr.copy()
            # 1. Smooth Z remap for whole body: 0 -> 0, an_z0 -> an_z1, kn_z0 -> kn_z1, hip_z0 -> hip_z1, sh_z0 -> sh_z1, above rigid!
            z_src = np.array([0.0, an_z0, kn_z0, hip_z0, sh_z0, sh_z0 + 1.0], dtype=np.float32)
            z_dst = np.array([0.0, an_z1, kn_z1, hip_z1, sh_z1, sh_z1 + 1.0], dtype=np.float32)
            out[:, 2] = np.interp(arr[:, 2], z_src, z_dst)

            # 2. Arms: piecewise linear remap of |x| from shoulder->elbow->wrist, rigid hand beyond wrist!
            ax = np.abs(arr[:, 0])
            sgn = np.sign(arr[:, 0])
            x_src = np.array([0.0, sh_x0, el_x0, wr_x0, wr_x0 + 1.0], dtype=np.float32)
            x_dst = np.array([0.0, sh_x1, el_x1, wr_x1, wr_x1 + 1.0], dtype=np.float32)
            ax_new = np.interp(ax, x_src, x_dst)
            arm_t = np.clip(is_arm_w, 0.0, 1.0) * smoothstep_np(sh_x0 - 0.03, sh_x0 + 0.015, ax)
            out[:, 0] = arr[:, 0] * (1.0 - arm_t) + (sgn * ax_new) * arm_t
            # Align arm Y/Z smoothly to rider-rig shoulder/wrist Y/Z
            wrist_t = smoothstep_np(el_x0, wr_x0, ax)
            target_arm_y = sh_y1 * (1.0 - wrist_t) + (-0.072) * wrist_t
            out[:, 1] = out[:, 1] + arm_t * (target_arm_y - sh_y0)
            out[:, 2] = out[:, 2] + arm_t * (sh_z1 - np.interp(sh_z0, z_src, z_dst))

            # 3. Legs: gently align knee/ankle X to ±0.116 and Y toward -0.062 so knees bend cleanly on rig pivots!
            leg_t = np.clip(is_leg_w, 0.0, 1.0) * smoothstep_np(hip_z0 + 0.04, hip_z0 - 0.08, arr[:, 2])
            out[:, 0] = out[:, 0] + leg_t * sgn * (leg_x1 - leg_x0)
            out[:, 1] = out[:, 1] + leg_t * (leg_y1 - leg_y0)
            return out

        arm_bones = ["UpperArm.L", "LowerArm.L", "Hand.L", "UpperArm.R", "LowerArm.R", "Hand.R"]
        leg_bones = ["UpperLeg.L", "LowerLeg.L", "Foot.L", "UpperLeg.R", "LowerLeg.R", "Foot.R"]
        v_arm_w = sum(weights_21[:, b21_idx[b]] for b in arm_bones)
        v_leg_w = sum(weights_21[:, b21_idx[b]] for b in leg_bones)

        b_arm_w = np.array([1.0 if map_anny_bone_to_21(bn) in arm_bones else 0.0 for bn in model.bone_labels], dtype=np.float32)
        b_leg_w = np.array([1.0 if map_anny_bone_to_21(bn) in leg_bones else 0.0 for bn in model.bone_labels], dtype=np.float32)

        return warp_points(pts, v_arm_w, v_leg_w), warp_points(bh, b_arm_w, b_leg_w)

    bh_raw = bh_tpose.copy()
    v_tpose, bh_tpose = align_to_rig_pivots(v_tpose, bh_raw)
    v_grip_l, _ = align_to_rig_pivots(v_grip_l, bh_raw)
    v_grip_r, _ = align_to_rig_pivots(v_grip_r, bh_raw)
    # Re-ground strictly at z = 0.0
    z_g = -float(v_tpose[:, 2].min())
    v_tpose[:, 2] += z_g
    v_grip_l[:, 2] += z_g
    v_grip_r[:, 2] += z_g
    bh_tpose[:, 2] += z_g

    print("Aligned joint check vs rider-rig.blend:")
    for bn_a, bn_r in (("upperarm01.L", "UpperArm.L"), ("lowerarm01.L", "LowerArm.L"), ("wrist.L", "Hand.L"),
                       ("upperleg01.L", "UpperLeg.L"), ("lowerleg01.L", "LowerLeg.L"), ("foot.L", "Foot.L")):
        print(f"  {bn_r:12s}: Anny={bh_tpose[j_idx[bn_a]].round(3)}")

    faces = model.faces.detach().numpy().astype(np.int32)
    uvs = model.texture_coordinates.detach().numpy().astype(np.float32)
    face_uvs = model.face_texture_coordinate_indices.detach().numpy().astype(np.int32)

    rows, cols = [], []
    for q in faces:
        for k in range(4):
            a, b = int(q[k]), int(q[(k + 1) % 4])
            rows.extend([a, b])
            cols.extend([b, a])
    adj = sp.csr_matrix((np.ones(len(rows)), (rows, cols)), shape=(len(v_tpose), len(v_tpose)))
    nc, comp_labels = connected_components(adj, directed=False)
    comp_sizes = [(int((comp_labels == c).sum()), c) for c in range(nc)]
    comp_sizes.sort(reverse=True)
    body_comp = comp_sizes[0][1]
    eye_comps = [c for sz, c in comp_sizes if 50 <= sz <= 120]

    eye_l_center = eye_r_center = None
    eye_radius = 0.015
    for c in eye_comps:
        ev = v_tpose[comp_labels == c]
        cen = ev.mean(axis=0)
        rad = float(np.linalg.norm(ev - cen, axis=1).mean())
        eye_radius = rad
        if cen[0] > 0:
            eye_l_center = cen
        else:
            eye_r_center = cen

    head_pos = bh_tpose[j_idx["head"]]
    body_v = v_tpose[comp_labels == body_comp]

    nose_mask = (np.abs(body_v[:, 0]) < 0.012) & (body_v[:, 2] < eye_l_center[2] - 0.010) & (body_v[:, 2] > eye_l_center[2] - 0.055)
    nose_tip = body_v[nose_mask][np.argmin(body_v[nose_mask][:, 1])]

    mouth_mask = (np.abs(body_v[:, 0]) < 0.010) & (body_v[:, 2] < nose_tip[2] - 0.016) & (body_v[:, 2] > nose_tip[2] - 0.044)
    mouth_pts = body_v[mouth_mask]
    front_m = mouth_pts[mouth_pts[:, 1] < np.percentile(mouth_pts[:, 1], 35)]
    mouth_center = front_m.mean(axis=0)

    head_v = body_v[body_v[:, 2] > head_pos[2] - 0.14]
    head_top = head_v[np.argmax(head_v[:, 2])]
    ear_l_v = body_v[(body_v[:, 0] > 0.055) & (body_v[:, 2] > eye_l_center[2] - 0.045) & (body_v[:, 2] < eye_l_center[2] + 0.025)]
    ear_l_pos = ear_l_v.mean(axis=0)

    landmarks = {
        "scale": float(scale),
        "head": head_pos.tolist(),
        "neck": bh_tpose[j_idx["neck01"]].tolist(),
        "chest": bh_tpose[j_idx["spine01"]].tolist(),
        "hips": bh_tpose[j_idx["spine05"]].tolist(),
        "eye.L": eye_l_center.tolist(),
        "eye.R": eye_r_center.tolist(),
        "eye_radius": float(eye_radius),
        "nose_tip": nose_tip.tolist(),
        "mouth_center": mouth_center.tolist(),
        "head_top": head_top.tolist(),
        "ear.L": ear_l_pos.tolist(),
        "upperarm.L": bh_tpose[j_idx["upperarm01.L"]].tolist(),
        "lowerarm.L": bh_tpose[j_idx["lowerarm01.L"]].tolist(),
        "wrist.L": bh_tpose[j_idx["wrist.L"]].tolist(),
        "upperleg.L": bh_tpose[j_idx["upperleg01.L"]].tolist(),
        "lowerleg.L": bh_tpose[j_idx["lowerleg01.L"]].tolist(),
        "foot.L": bh_tpose[j_idx["foot.L"]].tolist(),
        "body_comp": int(body_comp),
        "eye_comps": [int(c) for c in eye_comps],
    }

    body_face_mask = np.all(comp_labels[faces] == body_comp, axis=1)
    textures = generate_textures(
        args.out_dir,
        v_tpose,
        faces[body_face_mask],
        uvs,
        face_uvs[body_face_mask],
        landmarks,
    )
    landmarks["textures"] = textures

    np.savez_compressed(
        args.out_dir / "doubao_anny.npz",
        vertices_tpose=v_tpose.astype(np.float32),
        vertices_grip_l=v_grip_l.astype(np.float32),
        vertices_grip_r=v_grip_r.astype(np.float32),
        faces=faces,
        uvs=uvs,
        face_uvs=face_uvs,
        comp_labels=comp_labels.astype(np.int32),
        weights_21=weights_21,
        bone_names_21=np.array(BONES_21),
    )
    (args.out_dir / "doubao_landmarks.json").write_text(json.dumps(landmarks, indent=2), encoding="utf-8")
    print("SUCCESS v2! Exported Anny Doubao bundle to", args.out_dir)


if __name__ == "__main__":
    main()
