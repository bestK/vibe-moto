#!/usr/bin/env python3
"""
Offline CC0 Humanoid Animation Retargeter & Binary Pack Baker for Vibe Moto.

Downloads (with local cache in /tmp/ual_cache) Quaternius's CC0 1.0 Public Domain
Universal Animation Library 1 & 2, retargets 31 curated clips (including tactical
`slide`) plus synthesizes 2 PUBG-style tactical prone clips (`prone_idle`,
`prone_crawl`) to the exact 21-bone humanoid skeleton of `public/models/avatar_0.glb`
(shared by all 13 avatars `avatar_0..11.glb` and `character_human.glb`), and bakes
all 33 clips into:
  - public/models/human_anims.json  (metadata & clip index)
  - public/models/human_anims.bin   (Int16 quantized localDeltaQ + Float32 root-space hipsDelta)

Zero external dependencies (Python 3 standard library only).

License of source animations:
  Quaternius Universal Animation Library 1 & 2 — CC0 1.0 Universal (Public Domain).
"""

from __future__ import annotations

import argparse
import json
import math
import os
import struct
import sys
import urllib.request
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Tuple

# ---------------------------------------------------------------------------
# Paths & Source URLs
# ---------------------------------------------------------------------------

REPO_ROOT = Path(__file__).resolve().parent.parent
TARGET_GLB = REPO_ROOT / "public" / "models" / "avatar_0.glb"
OUT_JSON = REPO_ROOT / "public" / "models" / "human_anims.json"
OUT_BIN = REPO_ROOT / "public" / "models" / "human_anims.bin"
CACHE_DIR = Path("/tmp/ual_cache")

SOURCES = {
    "AnimationLibrary_Godot_Standard.gltf": (
        "https://raw.githubusercontent.com/J-Ponzo/gltf-universal-animation-library/"
        "main/glTF/AnimationLibrary_Godot_Standard.gltf"
    ),
    "AnimationLibrary_Godot_Standard.bin": (
        "https://raw.githubusercontent.com/J-Ponzo/gltf-universal-animation-library/"
        "main/glTF/AnimationLibrary_Godot_Standard.bin"
    ),
    "UAL2_Standard.glb": (
        "https://raw.githubusercontent.com/NafisRayan/Animate-Rigged-Humanoid-No-Blender/"
        "main/Universal%20Animation%20Library%202%5BStandard%5D/"
        "Universal%20Animation%20Library%202%5BStandard%5D/Unreal-Godot/UAL2_Standard.glb"
    ),
}

FPS = 24
QUAT_SCALE = 32767

# Exact 21-bone target skeleton order (matches avatar_0..11.glb & character_human.glb)
TARGET_BONES: List[str] = [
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

# Upper-body overlay mask (Abdomen..Hand.R = 1; Root, Hips, Legs = 0)
UPPER_BODY_MASK: List[int] = [
    0, 0,
    1, 1, 1, 1, 1,
    1, 1, 1, 1,
    1, 1, 1, 1,
    0, 0, 0,
    0, 0, 0,
]

# Exact 1-to-1 parent-preserving bone mapping: Target -> UAL1 (Rigify DEF-*)
BONE_MAP_UAL1: Dict[str, str] = {
    "Root": "root",
    "Hips": "DEF-hips",
    "Abdomen": "DEF-spine.001",
    "Torso": "DEF-spine.002",
    "Chest": "DEF-spine.003",
    "Neck": "DEF-neck",
    "Head": "DEF-head",
    "Shoulder.L": "DEF-shoulder.L",
    "UpperArm.L": "DEF-upper_arm.L",
    "LowerArm.L": "DEF-forearm.L",
    "Hand.L": "DEF-hand.L",
    "Shoulder.R": "DEF-shoulder.R",
    "UpperArm.R": "DEF-upper_arm.R",
    "LowerArm.R": "DEF-forearm.R",
    "Hand.R": "DEF-hand.R",
    "UpperLeg.L": "DEF-thigh.L",
    "LowerLeg.L": "DEF-shin.L",
    "Foot.L": "DEF-foot.L",
    "UpperLeg.R": "DEF-thigh.R",
    "LowerLeg.R": "DEF-shin.R",
    "Foot.R": "DEF-foot.R",
}

# Exact 1-to-1 parent-preserving bone mapping: Target -> UAL2 (UE/Godot Mannequin)
BONE_MAP_UAL2: Dict[str, str] = {
    "Root": "root",
    "Hips": "pelvis",
    "Abdomen": "spine_01",
    "Torso": "spine_02",
    "Chest": "spine_03",
    "Neck": "neck_01",
    "Head": "Head",
    "Shoulder.L": "clavicle_l",
    "UpperArm.L": "upperarm_l",
    "LowerArm.L": "lowerarm_l",
    "Hand.L": "hand_l",
    "Shoulder.R": "clavicle_r",
    "UpperArm.R": "upperarm_r",
    "LowerArm.R": "lowerarm_r",
    "Hand.R": "hand_r",
    "UpperLeg.L": "thigh_l",
    "LowerLeg.L": "calf_l",
    "Foot.L": "foot_l",
    "UpperLeg.R": "thigh_r",
    "LowerLeg.R": "calf_r",
    "Foot.R": "foot_r",
}

# Curated clips: (clip_id, source_pack, source_clip_name, loop)
CURATED_CLIPS: List[Tuple[str, str, str, bool]] = [
    # Locomotion
    ("idle", "UAL1", "Idle_Loop", True),
    ("walk", "UAL1", "Walk_Loop", True),
    ("jog", "UAL1", "Jog_Fwd_Loop", True),
    ("sprint", "UAL1", "Sprint_Loop", True),
    ("crouch_idle", "UAL1", "Crouch_Idle_Loop", True),
    ("crouch_walk", "UAL1", "Crouch_Fwd_Loop", True),
    ("slide", "UAL2", "Slide_Loop", True),
    ("jump_start", "UAL1", "Jump_Start", False),
    ("jump_loop", "UAL1", "Jump_Loop", True),
    ("jump_land", "UAL1", "Jump_Land", False),
    # Combat & Hit
    ("sword_a", "UAL2", "Sword_Regular_A", False),
    ("sword_b", "UAL2", "Sword_Regular_B", False),
    ("sword_c", "UAL2", "Sword_Regular_C", False),
    ("sword_heavy", "UAL2", "Sword_Heavy_Combo", False),
    ("punch_jab", "UAL1", "Punch_Jab", False),
    ("punch_cross", "UAL1", "Punch_Cross", False),
    ("melee_hook", "UAL2", "Melee_Hook", False),
    ("throw", "UAL2", "OverhandThrow", False),
    ("hit_chest", "UAL1", "Hit_Chest", False),
    ("hit_knockback", "UAL2", "Hit_Knockback", False),
    ("death", "UAL1", "Death01", False),
    ("get_up", "UAL2", "LayToIdle", False),
    # Parkour & Emotes
    ("roll", "UAL1", "Roll", False),
    ("dance", "UAL1", "Dance_Loop", True),
    ("fold_arms", "UAL2", "Idle_FoldArms_Loop", True),
    ("phone", "UAL2", "Idle_TalkingPhone_Loop", True),
    ("sit", "UAL1", "Sitting_Idle_Loop", True),
    ("yes", "UAL2", "Yes", False),
    ("no", "UAL2", "Idle_No_Loop", True),
    ("zombie", "UAL2", "Zombie_Walk_Fwd_Loop", True),
    ("interact", "UAL1", "Interact", False),
]


# ---------------------------------------------------------------------------
# Pure-Python Quaternion & Vector Math (XYZW convention, matching glTF & Three.js)
# ---------------------------------------------------------------------------

Quat = Tuple[float, float, float, float]
Vec3 = Tuple[float, float, float]

Q_IDENT: Quat = (0.0, 0.0, 0.0, 1.0)


def q_norm(q: Sequence[float]) -> Quat:
    n = math.sqrt(q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3])
    if n < 1e-12:
        return Q_IDENT
    inv = 1.0 / n
    return (q[0] * inv, q[1] * inv, q[2] * inv, q[3] * inv)


def q_conj(q: Quat) -> Quat:
    return (-q[0], -q[1], -q[2], q[3])


def q_dot(a: Quat, b: Quat) -> float:
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]


def q_mul(a: Quat, b: Quat) -> Quat:
    ax, ay, az, aw = a
    bx, by, bz, bw = b
    return (
        aw * bx + ax * bw + ay * bz - az * by,
        aw * by - ax * bz + ay * bw + az * bx,
        aw * bz + ax * by - ay * bx + az * bw,
        aw * bw - ax * bx - ay * by - az * bz,
    )


def q_slerp(a: Quat, b: Quat, t: float) -> Quat:
    ax, ay, az, aw = a
    bx, by, bz, bw = b
    dot = ax * bx + ay * by + az * bz + aw * bw
    if dot < 0.0:
        bx, by, bz, bw = -bx, -by, -bz, -bw
        dot = -dot
    if dot > 0.9995:
        return q_norm((
            ax + t * (bx - ax),
            ay + t * (by - ay),
            az + t * (bz - az),
            aw + t * (bw - aw),
        ))
    theta0 = math.acos(max(-1.0, min(1.0, dot)))
    sin0 = math.sin(theta0)
    s0 = math.sin((1.0 - t) * theta0) / sin0
    s1 = math.sin(t * theta0) / sin0
    return q_norm((
        s0 * ax + s1 * bx,
        s0 * ay + s1 * by,
        s0 * az + s1 * bz,
        s0 * aw + s1 * bw,
    ))


def q_rot(q: Quat, v: Vec3) -> Vec3:
    qx, qy, qz, qw = q
    vx, vy, vz = v
    tx = 2.0 * (qy * vz - qz * vy)
    ty = 2.0 * (qz * vx - qx * vz)
    tz = 2.0 * (qx * vy - qy * vx)
    return (
        vx + qw * tx + (qy * tz - qz * ty),
        vy + qw * ty + (qz * tx - qx * tz),
        vz + qw * tz + (qx * ty - qy * tx),
    )


def v_sub(a: Vec3, b: Vec3) -> Vec3:
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def v_add(a: Vec3, b: Vec3) -> Vec3:
    return (a[0] + b[0], a[1] + b[1], a[2] + b[2])


def v_norm(v: Vec3) -> Vec3:
    n = math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2])
    if n < 1e-12:
        return (0.0, 0.0, 0.0)
    return (v[0] / n, v[1] / n, v[2] / n)


def v_lerp(a: Vec3, b: Vec3, t: float) -> Vec3:
    return (
        a[0] + t * (b[0] - a[0]),
        a[1] + t * (b[1] - a[1]),
        a[2] + t * (b[2] - a[2]),
    )


def v_dot(a: Vec3, b: Vec3) -> float:
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def v_cross(a: Vec3, b: Vec3) -> Vec3:
    return (
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    )


def v_scale(v: Vec3, s: float) -> Vec3:
    return (v[0] * s, v[1] * s, v[2] * s)


def v_len(v: Vec3) -> float:
    return math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2])


def v_proj_perp(v: Vec3, axis: Vec3) -> Vec3:
    d = v_dot(v, axis)
    return v_norm((v[0] - d * axis[0], v[1] - d * axis[1], v[2] - d * axis[2]))


def q_axis_angle(axis: Vec3, rad: float) -> Quat:
    ax = v_norm(axis)
    h = 0.5 * rad
    s = math.sin(h)
    return (ax[0] * s, ax[1] * s, ax[2] * s, math.cos(h))


def q_euler_yxz(yaw_deg: float, pitch_deg: float, roll_deg: float) -> Quat:
    """Intrinsic Y (yaw) -> X (pitch) -> Z (roll) rotation in rig.root space."""
    qy = q_axis_angle((0.0, 1.0, 0.0), math.radians(yaw_deg))
    qx = q_axis_angle((1.0, 0.0, 0.0), math.radians(pitch_deg))
    qz = q_axis_angle((0.0, 0.0, 1.0), math.radians(roll_deg))
    return q_norm(q_mul(q_mul(qy, qx), qz))


def mat3_to_quat(m: List[List[float]]) -> Quat:
    """Convert a 3x3 proper rotation matrix (row-major) to unit quaternion (XYZW)."""
    tr = m[0][0] + m[1][1] + m[2][2]
    if tr > 0.0:
        s = math.sqrt(tr + 1.0) * 2.0
        w = 0.25 * s
        x = (m[2][1] - m[1][2]) / s
        y = (m[0][2] - m[2][0]) / s
        z = (m[1][0] - m[0][1]) / s
    elif m[0][0] > m[1][1] and m[0][0] > m[2][2]:
        s = math.sqrt(1.0 + m[0][0] - m[1][1] - m[2][2]) * 2.0
        w = (m[2][1] - m[1][2]) / s
        x = 0.25 * s
        y = (m[0][1] + m[1][0]) / s
        z = (m[0][2] + m[2][0]) / s
    elif m[1][1] > m[2][2]:
        s = math.sqrt(1.0 + m[1][1] - m[0][0] - m[2][2]) * 2.0
        w = (m[0][2] - m[2][0]) / s
        x = (m[0][1] + m[1][0]) / s
        y = 0.25 * s
        z = (m[1][2] + m[2][1]) / s
    else:
        s = math.sqrt(1.0 + m[2][2] - m[0][0] - m[1][1]) * 2.0
        w = (m[1][0] - m[0][1]) / s
        x = (m[0][2] + m[2][0]) / s
        y = (m[1][2] + m[2][1]) / s
        z = 0.25 * s
    return q_norm((x, y, z, w))


def quat_from_basis_match(u0: Vec3, p0: Vec3, u1: Vec3, p1: Vec3) -> Quat:
    """Exact rotation R mapping orthonormal frame [u0, p0_orth, u0 x p0_orth] -> [u1, p1_orth, u1 x p1_orth]."""
    u0 = v_norm(u0)
    p0 = v_proj_perp(p0, u0)
    r0 = v_cross(u0, p0)
    u1 = v_norm(u1)
    p1 = v_proj_perp(p1, u1)
    r1 = v_cross(u1, p1)
    m = [
        [u1[i] * u0[j] + p1[i] * p0[j] + r1[i] * r0[j] for j in range(3)]
        for i in range(3)
    ]
    return mat3_to_quat(m)


def solve_two_bone_ik(
    pos_a: Vec3,
    len1: float,
    len2: float,
    target_c: Vec3,
    pole_dir: Vec3,
) -> Tuple[Vec3, Vec3, Vec3]:
    """Analytical 2-bone IK returning (joint_b, clamped_c, unit_bend_dir)."""
    d_vec = v_sub(target_c, pos_a)
    d = v_len(d_vec)
    min_d = abs(len1 - len2) + 0.020
    max_d = len1 + len2 - 0.012
    if d < 1e-6:
        d_hat = (0.0, -1.0, 0.0)
        d = min_d
    else:
        d_hat = v_scale(d_vec, 1.0 / d)
        d = max(min_d, min(max_d, d))
    clamped_c = v_add(pos_a, v_scale(d_hat, d))
    x = (len1 * len1 - len2 * len2 + d * d) / (2.0 * d)
    h = math.sqrt(max(0.0, len1 * len1 - x * x))
    bend = v_proj_perp(pole_dir, d_hat)
    if v_len(bend) < 1e-5:
        bend = v_proj_perp((0.0, 1.0, 0.0), d_hat)
    pos_b = v_add(v_add(pos_a, v_scale(d_hat, x)), v_scale(bend, h))
    return pos_b, clamped_c, bend


# ---------------------------------------------------------------------------
# glTF / GLB Reader
# ---------------------------------------------------------------------------

COMP_FMT = {5120: "b", 5121: "B", 5122: "h", 5123: "H", 5125: "I", 5126: "f"}
TYPE_CNT = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}


class GltfAsset:
    def __init__(self, path: Path) -> None:
        self.path = path
        if path.suffix.lower() == ".glb":
            with open(path, "rb") as f:
                magic, _ver, _length = struct.unpack("<4sII", f.read(12))
                if magic != b"glTF":
                    raise ValueError(f"Invalid GLB magic in {path}")
                clen, ctype = struct.unpack("<I4s", f.read(8))
                if ctype != b"JSON":
                    raise ValueError(f"Missing JSON chunk in {path}")
                self.gltf = json.loads(f.read(clen).decode("utf-8"))
                blen, btype = struct.unpack("<I4s", f.read(8))
                if btype != b"BIN\x00":
                    raise ValueError(f"Missing BIN chunk in {path}")
                self.buf = f.read(blen)
        else:
            with open(path, "r", encoding="utf-8") as f:
                self.gltf = json.load(f)
            bin_uri = self.gltf["buffers"][0]["uri"]
            with open(path.parent / bin_uri, "rb") as f:
                self.buf = f.read()

        self.nodes: List[dict] = self.gltf["nodes"]
        self.parent: Dict[int, int] = {}
        self.name_to_idx: Dict[str, int] = {}
        for i, n in enumerate(self.nodes):
            name = n.get("name", "")
            if name and name not in self.name_to_idx:
                self.name_to_idx[name] = i
            for c in n.get("children", []):
                self.parent[c] = i

        self._accessor_cache: Dict[int, list] = {}
        self.rest_local_pos: Dict[int, Vec3] = {}
        self.rest_local_rot: Dict[int, Quat] = {}
        self.rest_local_scale: Dict[int, Vec3] = {}
        self.rest_world_pos: Dict[int, Vec3] = {}
        self.rest_world_rot: Dict[int, Quat] = {}
        self.rest_world_scale: Dict[int, Vec3] = {}
        self._compute_rest_transforms()

    def _compute_rest_transforms(self) -> None:
        for i, n in enumerate(self.nodes):
            t = n.get("translation", [0.0, 0.0, 0.0])
            r = n.get("rotation", [0.0, 0.0, 0.0, 1.0])
            s = n.get("scale", [1.0, 1.0, 1.0])
            self.rest_local_pos[i] = (float(t[0]), float(t[1]), float(t[2]))
            self.rest_local_rot[i] = q_norm((float(r[0]), float(r[1]), float(r[2]), float(r[3])))
            self.rest_local_scale[i] = (float(s[0]), float(s[1]), float(s[2]))

        def solve(i: int) -> Tuple[Vec3, Quat, Vec3]:
            if i in self.rest_world_pos:
                return self.rest_world_pos[i], self.rest_world_rot[i], self.rest_world_scale[i]
            t = self.rest_local_pos[i]
            r = self.rest_local_rot[i]
            s = self.rest_local_scale[i]
            if i in self.parent:
                pp, pr, ps = solve(self.parent[i])
                st = (t[0] * ps[0], t[1] * ps[1], t[2] * ps[2])
                rt = q_rot(pr, st)
                wp = v_add(pp, rt)
                wr = q_norm(q_mul(pr, r))
                ws = (ps[0] * s[0], ps[1] * s[1], ps[2] * s[2])
            else:
                wp, wr, ws = t, r, s
            self.rest_world_pos[i] = wp
            self.rest_world_rot[i] = wr
            self.rest_world_scale[i] = ws
            return wp, wr, ws

        for i in range(len(self.nodes)):
            solve(i)

    def read_accessor(self, idx: int) -> list:
        if idx in self._accessor_cache:
            return self._accessor_cache[idx]
        acc = self.gltf["accessors"][idx]
        bv = self.gltf["bufferViews"][acc["bufferView"]]
        offset = bv.get("byteOffset", 0) + acc.get("byteOffset", 0)
        count = acc["count"]
        ncomp = TYPE_CNT[acc["type"]]
        fmt = COMP_FMT[acc["componentType"]]
        item_fmt = "<" + fmt * ncomp
        stride = bv.get("byteStride", struct.calcsize(item_fmt))
        out = []
        for i in range(count):
            vals = struct.unpack_from(item_fmt, self.buf, offset + i * stride)
            out.append(vals[0] if ncomp == 1 else vals)
        self._accessor_cache[idx] = out
        return out

    def get_animation(self, name: str) -> dict:
        for a in self.gltf.get("animations", []):
            if a.get("name") == name:
                return a
        raise KeyError(f"Animation '{name}' not found in {self.path}")


def sample_channel(
    times: List[float],
    values: list,
    t: float,
    interpolation: str,
    is_quat: bool,
) -> tuple:
    """Evaluate a glTF animation channel at time `t`."""
    n = len(times)
    if n == 0:
        return Q_IDENT if is_quat else (0.0, 0.0, 0.0)

    def val_at(k: int) -> tuple:
        if interpolation == "CUBICSPLINE":
            return values[k * 3 + 1]
        return values[k]

    if t <= times[0] or n == 1:
        v = val_at(0)
        return q_norm(v) if is_quat else (float(v[0]), float(v[1]), float(v[2]))
    if t >= times[-1]:
        v = val_at(n - 1)
        return q_norm(v) if is_quat else (float(v[0]), float(v[1]), float(v[2]))

    # Binary search for segment times[lo] <= t <= times[lo + 1]
    lo, hi = 0, n - 1
    while hi - lo > 1:
        mid = (lo + hi) // 2
        if times[mid] <= t:
            lo = mid
        else:
            hi = mid

    t0, t1 = times[lo], times[hi]
    dt = t1 - t0
    alpha = (t - t0) / dt if dt > 1e-9 else 0.0

    if interpolation == "STEP":
        v = val_at(lo)
        return q_norm(v) if is_quat else (float(v[0]), float(v[1]), float(v[2]))

    if interpolation == "CUBICSPLINE":
        v0 = values[lo * 3 + 1]
        b0 = values[lo * 3 + 2]
        a1 = values[hi * 3 + 0]
        v1 = values[hi * 3 + 1]
        s = alpha
        s2 = s * s
        s3 = s2 * s
        h00 = 2.0 * s3 - 3.0 * s2 + 1.0
        h10 = s3 - 2.0 * s2 + s
        h01 = -2.0 * s3 + 3.0 * s2
        h11 = s3 - s2
        out = tuple(
            h00 * v0[c] + h10 * dt * b0[c] + h01 * v1[c] + h11 * dt * a1[c]
            for c in range(len(v0))
        )
        return q_norm(out) if is_quat else (float(out[0]), float(out[1]), float(out[2]))

    # Default: LINEAR
    v0 = val_at(lo)
    v1 = val_at(hi)
    if is_quat:
        return q_slerp(q_norm(v0), q_norm(v1), alpha)
    return v_lerp(
        (float(v0[0]), float(v0[1]), float(v0[2])),
        (float(v1[0]), float(v1[1]), float(v1[2])),
        alpha,
    )


# ---------------------------------------------------------------------------
# Downloader (caches in /tmp/ual_cache)
# ---------------------------------------------------------------------------

def ensure_sources_cached(force: bool = False) -> None:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    for filename, url in SOURCES.items():
        dst = CACHE_DIR / filename
        if dst.exists() and dst.stat().st_size > 1024 and not force:
            continue
        print(f"Downloading {filename} -> {dst} ...")
        req = urllib.request.Request(url, headers={"User-Agent": "vibe-moto-anim-baker/1.0"})
        with urllib.request.urlopen(req, timeout=120) as resp:
            data = resp.read()
        dst.write_bytes(data)
        print(f"  saved {len(data):,} bytes")


# ---------------------------------------------------------------------------
# Retargeting Core
# ---------------------------------------------------------------------------

def normalize_bone_key(name: str) -> str:
    return "".join(ch for ch in name.lower() if ch.isalnum())


def retarget_clip(
    src: GltfAsset,
    tgt: GltfAsset,
    bone_map: Dict[str, str],
    anim_name: str,
    loop: bool,
    fps: int = FPS,
) -> Tuple[float, List[List[Quat]], List[Vec3]]:
    """
    Retarget `anim_name` from `src` to `tgt` using exact world-space rest-relative
    quaternion retargeting:
        delta_world = Ws_rest[p] * (qs(t) * qs_rest^-1) * Ws_rest[p]^-1
        localDeltaQ = Wt_rest[b]^-1 * delta_world * Wt_rest[b]

    By induction over the parent-preserving 21-bone hierarchy, applying
        qt(t)[b] = qt_rest[b] * localDeltaQ[b]
    yields exact world rotation delta equality:
        Wt(t)[b] * Wt_rest[b]^-1 == Ws(t)[b] * Ws_rest[b]^-1
    regardless of Blender bone-roll differences!
    """
    anim = src.get_animation(anim_name)

    # Index rotation & translation channels by source node index
    rot_channels: Dict[int, Tuple[List[float], list, str]] = {}
    pos_channels: Dict[int, Tuple[List[float], list, str]] = {}
    duration = 0.0

    for ch in anim["channels"]:
        target_node = ch["target"].get("node")
        path = ch["target"]["path"]
        if target_node is None:
            continue
        sampler = anim["samplers"][ch["sampler"]]
        times = src.read_accessor(sampler["input"])
        vals = src.read_accessor(sampler["output"])
        interp = sampler.get("interpolation", "LINEAR")
        if times:
            duration = max(duration, float(times[-1]))
        if path == "rotation":
            rot_channels[target_node] = (times, vals, interp)
        elif path == "translation":
            pos_channels[target_node] = (times, vals, interp)

    if duration <= 1e-6:
        raise ValueError(f"Clip '{anim_name}' has zero duration")

    # Frame count & sample times:
    # - Looping: N = max(2, round(duration * fps)), t_i = (i / N) * duration
    #   so frame N-1 -> frame 0 wraps seamlessly without a duplicate frame pause.
    # - One-shot: N = max(2, round(duration * fps) + 1), t_i = (i / (N - 1)) * duration
    #   so frame 0 is exact t=0 and frame N-1 is exact t=duration.
    if loop:
        frame_count = max(2, int(round(duration * fps)))
        sample_times = [(i / frame_count) * duration for i in range(frame_count)]
    else:
        frame_count = max(2, int(round(duration * fps)) + 1)
        sample_times = [(i / (frame_count - 1)) * duration for i in range(frame_count)]

    # Pre-resolve source & target node indices and rest rotations
    src_idx_by_b: List[int] = []
    src_parent_wrot: List[Quat] = []
    src_local_rest_inv: List[Quat] = []
    tgt_wrot: List[Quat] = []
    tgt_wrot_inv: List[Quat] = []

    for bname in TARGET_BONES:
        sname = bone_map[bname]
        si = src.name_to_idx[sname]
        ti = tgt.name_to_idx[bname]
        src_idx_by_b.append(si)

        sp = src.parent.get(si)
        ws_p = src.rest_world_rot[sp] if sp is not None else Q_IDENT
        src_parent_wrot.append(ws_p)
        src_local_rest_inv.append(q_conj(src.rest_local_rot[si]))

        wt_b = tgt.rest_world_rot[ti]
        tgt_wrot.append(wt_b)
        tgt_wrot_inv.append(q_conj(wt_b))

    # Hips translation scaling: ratio of standing hips height (tgt / src)
    src_hips_idx = src.name_to_idx[bone_map["Hips"]]
    tgt_hips_idx = tgt.name_to_idx["Hips"]
    src_hips_parent_idx = src.parent[src_hips_idx]
    src_hips_parent_wp = src.rest_world_pos[src_hips_parent_idx]
    src_hips_parent_wr = src.rest_world_rot[src_hips_parent_idx]
    src_hips_parent_ws = src.rest_world_scale[src_hips_parent_idx]
    src_hips_rest_wp = src.rest_world_pos[src_hips_idx]
    tgt_hips_rest_wp = tgt.rest_world_pos[tgt_hips_idx]
    hips_height_scale = tgt_hips_rest_wp[1] / max(1e-4, src_hips_rest_wp[1])

    frames_quats: List[List[Quat]] = []
    frames_hips: List[Vec3] = []
    prev_quats: Optional[List[Quat]] = None

    for t in sample_times:
        q_frame: List[Quat] = []
        for bi in range(len(TARGET_BONES)):
            si = src_idx_by_b[bi]
            if bi == 0:
                # Root stays identity (all clips are in-place; hips carries pelvis orientation)
                local_delta = Q_IDENT
            elif si in rot_channels:
                times, vals, interp = rot_channels[si]
                qs_t = sample_channel(times, vals, t, interp, is_quat=True)
                # qs_delta_local = qs(t) * qs_rest^-1
                qs_delta = q_mul(qs_t, src_local_rest_inv[bi])
                # delta_world = Ws_rest[p] * qs_delta * Ws_rest[p]^-1
                ws_p = src_parent_wrot[bi]
                delta_world = q_mul(q_mul(ws_p, qs_delta), q_conj(ws_p))
                # localDeltaQ = Wt_rest[b]^-1 * delta_world * Wt_rest[b]
                local_delta = q_norm(q_mul(q_mul(tgt_wrot_inv[bi], delta_world), tgt_wrot[bi]))
            else:
                local_delta = Q_IDENT

            # Hemisphere continuity across consecutive frames (prevents SLERP long-way flip)
            if prev_quats is not None and q_dot(prev_quats[bi], local_delta) < 0.0:
                local_delta = (-local_delta[0], -local_delta[1], -local_delta[2], -local_delta[3])
            elif prev_quats is None and local_delta[3] < 0.0:
                local_delta = (-local_delta[0], -local_delta[1], -local_delta[2], -local_delta[3])

            q_frame.append(local_delta)

        prev_quats = q_frame
        frames_quats.append(q_frame)

        # Hips world-space offset converted from glTF (+Z fwd, +X left, +Y up)
        # to Three.js rig.root space (-Z fwd, +X right, +Y up) since rig.model.rotation.y = PI
        if src_hips_idx in pos_channels:
            times, vals, interp = pos_channels[src_hips_idx]
            hp_local = sample_channel(times, vals, t, interp, is_quat=False)
            hp_scaled = (
                hp_local[0] * src_hips_parent_ws[0],
                hp_local[1] * src_hips_parent_ws[1],
                hp_local[2] * src_hips_parent_ws[2],
            )
            hp_world = v_add(src_hips_parent_wp, q_rot(src_hips_parent_wr, hp_scaled))
            d_gltf = v_sub(hp_world, src_hips_rest_wp)
            # Rotate by Y=PI into rig.root space: (dx, dy, dz)_root = (-dx, +dy, -dz)_gltf
            dx_root = -d_gltf[0] * hips_height_scale
            dy_root = d_gltf[1] * hips_height_scale
            dz_root = -d_gltf[2] * hips_height_scale
            frames_hips.append((dx_root, dy_root, dz_root))
        else:
            frames_hips.append((0.0, 0.0, 0.0))

    return duration, frames_quats, frames_hips


# ---------------------------------------------------------------------------
# Forward-Kinematics Self-Verification on avatar_0.glb
# ---------------------------------------------------------------------------

def evaluate_target_fk(
    tgt: GltfAsset,
    local_deltas: List[Quat],
    hips_delta_root: Vec3,
) -> Dict[str, Tuple[Vec3, Quat]]:
    """
    Reconstruct world-space bone positions & rotations of `avatar_0.glb` in
    Vibe Moto `rig.root` space (character facing -Z, +Y up, +X right) after applying:
      - rig.model.position = hips_delta_root
      - rig.model.rotation.y = PI
      - bone.quaternion = restQuat * localDeltaQ
    """
    delta_by_node: Dict[int, Quat] = {}
    for bi, bname in enumerate(TARGET_BONES):
        delta_by_node[tgt.name_to_idx[bname]] = local_deltas[bi]

    # Root-level rotation Y = PI -> q = (0, 1, 0, 0)
    q_y_pi: Quat = (0.0, 1.0, 0.0, 0.0)
    wpos: Dict[int, Vec3] = {}
    wrot: Dict[int, Quat] = {}
    wscl: Dict[int, Vec3] = {}

    def solve(i: int) -> Tuple[Vec3, Quat, Vec3]:
        if i in wpos:
            return wpos[i], wrot[i], wscl[i]
        t = tgt.rest_local_pos[i]
        r = tgt.rest_local_rot[i]
        if i in delta_by_node:
            r = q_norm(q_mul(r, delta_by_node[i]))
        s = tgt.rest_local_scale[i]
        if i in tgt.parent:
            pp, pr, ps = solve(tgt.parent[i])
        else:
            pp, pr, ps = hips_delta_root, q_y_pi, (1.0, 1.0, 1.0)
        st = (t[0] * ps[0], t[1] * ps[1], t[2] * ps[2])
        wp = v_add(pp, q_rot(pr, st))
        wr = q_norm(q_mul(pr, r))
        ws = (ps[0] * s[0], ps[1] * s[1], ps[2] * s[2])
        wpos[i], wrot[i], wscl[i] = wp, wr, ws
        return wp, wr, ws

    for i in range(len(tgt.nodes)):
        solve(i)

    return {bname: (wpos[tgt.name_to_idx[bname]], wrot[tgt.name_to_idx[bname]]) for bname in TARGET_BONES}


# ---------------------------------------------------------------------------
# Procedural PUBG Tactical Prone Synthesizer (rig.root world-space -> localDeltaQ)
# ---------------------------------------------------------------------------

def _align_hemisphere(
    frames_quats: List[List[Quat]],
) -> List[List[Quat]]:
    """Ensure consecutive frames take the shortest-arc quaternion hemisphere."""
    out: List[List[Quat]] = []
    prev: Optional[List[Quat]] = None
    for q_frame in frames_quats:
        aligned: List[Quat] = []
        for bi, q in enumerate(q_frame):
            if prev is not None and q_dot(prev[bi], q) < 0.0:
                q = (-q[0], -q[1], -q[2], -q[3])
            elif prev is None and q[3] < 0.0:
                q = (-q[0], -q[1], -q[2], -q[3])
            aligned.append(q)
        prev = aligned
        out.append(aligned)
    return out


class ProneRigSolver:
    """
    Synthesizes anatomically accurate prone poses in Vibe Moto `rig.root` world space
    (-Z forward, +Y up, +X right) and converts every bone rotation through the exact
    rest-relative formula:
        delta_gltf  = q_y_pi^-1 * (D_root[parent]^-1 * D_root[bone]) * q_y_pi
        localDeltaQ = Wt_rest[bone]^-1 * delta_gltf * Wt_rest[bone]
    so the baked frames work identically on all 13 avatars (avatar_0..11 & character_human).
    """

    def __init__(self, tgt: GltfAsset) -> None:
        self.tgt = tgt
        fk0 = evaluate_target_fk(tgt, [Q_IDENT] * len(TARGET_BONES), (0.0, 0.0, 0.0))
        self.rest_pos: Dict[str, Vec3] = {bn: fk0[bn][0] for bn in TARGET_BONES}
        self.q_y_pi: Quat = (0.0, 1.0, 0.0, 0.0)
        self.q_y_pi_inv: Quat = q_conj(self.q_y_pi)

    def _seg_info(self, a: str, c: str) -> Tuple[Vec3, float]:
        v = v_sub(self.rest_pos[c], self.rest_pos[a])
        return v_norm(v), v_len(v)

    def _fk_positions(
        self,
        d_root: Dict[str, Quat],
        hips_delta: Vec3,
        chain: Sequence[Tuple[str, str]],
    ) -> Dict[str, Vec3]:
        pos: Dict[str, Vec3] = {
            "Root": v_add(self.rest_pos["Root"], hips_delta),
            "Hips": v_add(self.rest_pos["Hips"], hips_delta),
        }
        for p_name, c_name in chain:
            off0 = v_sub(self.rest_pos[c_name], self.rest_pos[p_name])
            pos[c_name] = v_add(pos[p_name], q_rot(d_root[p_name], off0))
        return pos

    def _to_local_deltas(self, d_root: Dict[str, Quat]) -> List[Quat]:
        local_deltas: List[Quat] = []
        for bi, bn in enumerate(TARGET_BONES):
            if bi == 0:
                local_deltas.append(Q_IDENT)
                continue
            ti = self.tgt.name_to_idx[bn]
            p_name = self.tgt.nodes[self.tgt.parent[ti]]["name"]
            dr_p = d_root.get(p_name, Q_IDENT)
            dr_b = d_root[bn]
            # Parent-relative rotation in rig.root space, conjugated into glTF world space
            delta_root = q_norm(q_mul(q_conj(dr_p), dr_b))
            delta_gltf = q_norm(q_mul(q_mul(self.q_y_pi_inv, delta_root), self.q_y_pi))
            wt_b = self.tgt.rest_world_rot[ti]
            ldq = q_norm(q_mul(q_mul(q_conj(wt_b), delta_gltf), wt_b))
            local_deltas.append(ldq)
        return local_deltas

    def solve_frame(
        self,
        hips_delta: Vec3,
        hips_ypr: Vec3,
        abd_ypr: Vec3,
        torso_ypr: Vec3,
        chest_ypr: Vec3,
        neck_ypr: Vec3,
        head_world_ypr: Vec3,
        sh_l_ypr: Vec3,
        sh_r_ypr: Vec3,
        hand_l_target: Vec3,
        elbow_l_pole: Vec3,
        hand_l_wrist_ypr: Vec3,
        hand_r_target: Vec3,
        elbow_r_pole: Vec3,
        hand_r_wrist_ypr: Vec3,
        foot_l_target: Vec3,
        knee_l_pole: Vec3,
        foot_l_ankle_ypr: Vec3,
        foot_r_target: Vec3,
        knee_r_pole: Vec3,
        foot_r_ankle_ypr: Vec3,
    ) -> Tuple[List[Quat], Vec3]:
        d: Dict[str, Quat] = {"Root": Q_IDENT}
        d["Hips"] = q_euler_yxz(*hips_ypr)
        d["Abdomen"] = q_norm(q_mul(d["Hips"], q_euler_yxz(*abd_ypr)))
        d["Torso"] = q_norm(q_mul(d["Abdomen"], q_euler_yxz(*torso_ypr)))
        d["Chest"] = q_norm(q_mul(d["Torso"], q_euler_yxz(*chest_ypr)))
        d["Neck"] = q_norm(q_mul(d["Chest"], q_euler_yxz(*neck_ypr)))
        # World-stabilized Head keeps gaze locked smoothly along -Z regardless of torso roll/yaw
        d["Head"] = q_euler_yxz(*head_world_ypr)
        d["Shoulder.L"] = q_norm(q_mul(d["Chest"], q_euler_yxz(*sh_l_ypr)))
        d["Shoulder.R"] = q_norm(q_mul(d["Chest"], q_euler_yxz(*sh_r_ypr)))

        pos = self._fk_positions(
            d,
            hips_delta,
            [
                ("Hips", "Abdomen"),
                ("Abdomen", "Torso"),
                ("Torso", "Chest"),
                ("Chest", "Neck"),
                ("Neck", "Head"),
                ("Chest", "Shoulder.L"),
                ("Shoulder.L", "UpperArm.L"),
                ("Chest", "Shoulder.R"),
                ("Shoulder.R", "UpperArm.R"),
                ("Hips", "UpperLeg.L"),
                ("Hips", "UpperLeg.R"),
            ],
        )

        # Arms via 2-bone analytical IK (elbow point faces +Z in T-pose)
        for side, hand_t, pole, wrist_ypr in (
            ("L", hand_l_target, elbow_l_pole, hand_l_wrist_ypr),
            ("R", hand_r_target, elbow_r_pole, hand_r_wrist_ypr),
        ):
            ua, la, ha = f"UpperArm.{side}", f"LowerArm.{side}", f"Hand.{side}"
            u0_u, len1 = self._seg_info(ua, la)
            u0_l, len2 = self._seg_info(la, ha)
            pos_b, pos_c, bend = solve_two_bone_ik(pos[ua], len1, len2, hand_t, pole)
            u1_u = v_norm(v_sub(pos_b, pos[ua]))
            u1_l = v_norm(v_sub(pos_c, pos_b))
            d[ua] = quat_from_basis_match(u0_u, (0.0, 0.0, 1.0), u1_u, bend)
            d[la] = quat_from_basis_match(u0_l, (0.0, 0.0, 1.0), u1_l, bend)
            d[ha] = q_norm(q_mul(d[la], q_euler_yxz(*wrist_ypr)))

        # Legs via 2-bone analytical IK (kneecap faces -Z in T-pose)
        for side, foot_t, pole, ankle_ypr in (
            ("L", foot_l_target, knee_l_pole, foot_l_ankle_ypr),
            ("R", foot_r_target, knee_r_pole, foot_r_ankle_ypr),
        ):
            ul, ll, ft = f"UpperLeg.{side}", f"LowerLeg.{side}", f"Foot.{side}"
            u0_u, len1 = self._seg_info(ul, ll)
            u0_l, len2 = self._seg_info(ll, ft)
            pos_b, pos_c, bend = solve_two_bone_ik(pos[ul], len1, len2, foot_t, pole)
            u1_u = v_norm(v_sub(pos_b, pos[ul]))
            u1_l = v_norm(v_sub(pos_c, pos_b))
            d[ul] = quat_from_basis_match(u0_u, (0.0, 0.0, -1.0), u1_u, bend)
            d[ll] = quat_from_basis_match(u0_l, (0.0, 0.0, -1.0), u1_l, bend)
            d[ft] = q_norm(q_mul(d[ll], q_euler_yxz(*ankle_ypr)))

        return self._to_local_deltas(d), hips_delta


def synthesize_prone_idle(
    tgt: GltfAsset,
    fps: int = FPS,
) -> Tuple[float, List[List[Quat]], List[Vec3]]:
    """
    Synthesize a 2.0s (48-frame) looping PUBG-style military prone idle:
    - Face-down grounded torso (Hips pitched -84 deg, y ~ 0.16m)
    - Spine arches up (+21 deg total) and Neck/Head lift (+53 deg) looking straight along -Z
    - Both elbows propped forward-outward near ground with forearms angled inward in ready stance
    - Legs stretched backward (+Z), slightly splayed, boots resting cleanly above ground
    - Subtle breathing oscillation on chest, shoulders, head, and hips
    """
    solver = ProneRigSolver(tgt)
    duration = 2.0
    frame_count = int(round(duration * fps))  # 48 frames
    frames_quats: List[List[Quat]] = []
    frames_hips: List[Vec3] = []

    for fi in range(frame_count):
        phi = 2.0 * math.pi * (fi / frame_count)
        br = math.sin(phi)
        br_lag = math.sin(phi - 0.5)
        scan = math.sin(phi + 0.3)

        ldq, hd = solver.solve_frame(
            hips_delta=(0.0, -0.695 + 0.004 * br, 0.06),
            hips_ypr=(0.0, -84.0, 0.0),
            abd_ypr=(0.0, 6.0 + 0.5 * br, 0.0),
            torso_ypr=(0.0, 7.5 + 1.0 * br, 0.0),
            chest_ypr=(0.0, 7.5 + 1.2 * br, 0.0),
            neck_ypr=(0.0, 26.0, 0.0),
            head_world_ypr=(2.5 * scan, -7.0 + 1.2 * br_lag, 0.8 * scan),
            sh_l_ypr=(10.0, 4.0 + 1.2 * br, -8.0),
            sh_r_ypr=(-10.0, 4.0 + 1.2 * br, 8.0),
            hand_l_target=(-0.06, 0.145 + 0.004 * br, -0.73),
            elbow_l_pole=(-0.90, -0.75, 0.20),
            hand_l_wrist_ypr=(0.0, 0.0, -12.0),
            hand_r_target=(0.07, 0.155 + 0.004 * br, -0.69),
            elbow_r_pole=(0.90, -0.75, 0.20),
            hand_r_wrist_ypr=(0.0, 0.0, 12.0),
            foot_l_target=(-0.22, 0.068, 0.86),
            knee_l_pole=(-0.55, -1.0, 0.0),
            foot_l_ankle_ypr=(0.0, -35.0, -10.0),
            foot_r_target=(0.20, 0.068, 0.87),
            knee_r_pole=(0.55, -1.0, 0.0),
            foot_r_ankle_ypr=(0.0, -35.0, 10.0),
        )
        frames_quats.append(ldq)
        frames_hips.append(hd)

    return duration, _align_hemisphere(frames_quats), frames_hips


def synthesize_prone_crawl(
    tgt: GltfAsset,
    fps: int = FPS,
) -> Tuple[float, List[List[Quat]], List[Vec3]]:
    """
    Synthesize a 1.25s (30-frame) looping PUBG-style military low-crawl:
    - Face-down grounded torso (Hips y ~ 0.17-0.18m) with rhythmic hip roll (+/-7.5 deg),
      hip yaw (+/-8.5 deg), and torso counter-twist
    - World-stabilized Head stays lifted (y ~ 0.40m) looking straight forward along -Z
    - Contralateral leopard-crawl drive: when right arm reaches forward (-Z) to plant and pull,
      left knee draws outward-forward along the ground to push (and vice versa on half-cycle)
    """
    solver = ProneRigSolver(tgt)
    duration = 1.25
    frame_count = int(round(duration * fps))  # 30 frames
    frames_quats: List[List[Quat]] = []
    frames_hips: List[Vec3] = []

    def arm_traj(phase: float, side_sign: float) -> Tuple[Vec3, Vec3, Vec3]:
        s = math.sin(phase)
        c = math.cos(phase)
        # C-infinity smooth lift during forward recovery swing
        swing_lift = (0.5 * (1.0 + c)) ** 2
        hz = -0.70 - 0.095 * s
        hy = 0.095 + 0.065 * swing_lift
        hx = side_sign * (0.145 + 0.050 * swing_lift - 0.025 * s)
        pole = (side_sign * 0.92, -0.60 + 0.20 * swing_lift, 0.25)
        wrist_ypr = (0.0, -8.0 * swing_lift, side_sign * 10.0)
        return (hx, hy, hz), pole, wrist_ypr

    def leg_traj(phase: float, side_sign: float) -> Tuple[Vec3, Vec3, Vec3]:
        s = math.sin(phase)
        c = math.cos(phase)
        draw = 0.5 * (1.0 + s)
        draw_e = draw * draw * (3.0 - 2.0 * draw)
        swing_lift = (0.5 * (1.0 + c)) ** 2
        fx = side_sign * (0.17 + 0.11 * draw_e)
        fy = 0.065 + 0.022 * swing_lift + 0.008 * draw_e
        fz = 0.87 - 0.27 * draw_e
        pole = (side_sign * (0.65 + 0.65 * draw_e), -0.65 + 0.50 * draw_e, -0.25 * draw_e)
        ankle_ypr = (0.0, -35.0 + 30.0 * draw_e, side_sign * (12.0 + 18.0 * draw_e))
        return (fx, fy, fz), pole, ankle_ypr

    for fi in range(frame_count):
        phi = 2.0 * math.pi * (fi / frame_count)
        s = math.sin(phi)
        c2 = math.cos(2.0 * phi)

        hips_dx = 0.032 * s
        hips_dy = -0.690 + 0.012 * (s * s)
        hips_dz = 0.06 - 0.022 * c2

        hand_r_t, pole_r, wr_r = arm_traj(phi, 1.0)
        hand_l_t, pole_l, wr_l = arm_traj(phi + math.pi, -1.0)
        # Contralateral: left leg draws forward with right arm reach, right leg with left arm
        foot_l_t, kpole_l, ank_l = leg_traj(phi, -1.0)
        foot_r_t, kpole_r, ank_r = leg_traj(phi + math.pi, 1.0)

        ldq, hd = solver.solve_frame(
            hips_delta=(hips_dx, hips_dy, hips_dz),
            hips_ypr=(-8.5 * s, -84.5 + 1.2 * c2, -7.5 * s),
            abd_ypr=(5.0 * s, 5.5, 3.5 * s),
            torso_ypr=(6.5 * s, 6.5, 3.0 * s),
            chest_ypr=(6.0 * s, 6.5, 2.0 * s),
            neck_ypr=(-4.0 * s, 26.0, 0.0),
            head_world_ypr=(-3.0 * s, -7.0 + 1.5 * c2, -1.5 * s),
            sh_l_ypr=(12.0 - 8.0 * s, 4.0, -7.0),
            sh_r_ypr=(-12.0 - 8.0 * s, 4.0, 7.0),
            hand_l_target=hand_l_t,
            elbow_l_pole=pole_l,
            hand_l_wrist_ypr=wr_l,
            hand_r_target=hand_r_t,
            elbow_r_pole=pole_r,
            hand_r_wrist_ypr=wr_r,
            foot_l_target=foot_l_t,
            knee_l_pole=kpole_l,
            foot_l_ankle_ypr=ank_l,
            foot_r_target=foot_r_t,
            knee_r_pole=kpole_r,
            foot_r_ankle_ypr=ank_r,
        )
        frames_quats.append(ldq)
        frames_hips.append(hd)

    return duration, _align_hemisphere(frames_quats), frames_hips


SYNTHESIZED_CLIPS = [
    ("prone_idle", "PROCEDURAL:PUBG_Prone_Idle", True, synthesize_prone_idle),
    ("prone_crawl", "PROCEDURAL:PUBG_Prone_Crawl", True, synthesize_prone_crawl),
]


def verify_baked_pack(
    tgt: GltfAsset,
    ual1: GltfAsset,
    ual2: GltfAsset,
    meta: dict,
    bin_bytes: bytes,
) -> None:
    """
    Comprehensive mathematical verification of the baked binary pack:
      1. File size, layout bounds, zero NaNs, unit quaternion norms.
      2. Exact source-vs-target world-rotation-delta fidelity across ALL 30 clips,
         ALL 1,200 frames, and ALL 20 animated bones after Int16 quantization round-trip.
      3. T-pose identity sanity check.
      4. Forward kinematics limb-direction & foot-height proof in rig.root space
         (-Z = forward, +Y = up, +X = character right) for idle, walk, sword_a, dance, sit, fold_arms.
    """
    total_frames = meta["totalFrames"]
    bone_count = meta["boneCount"]
    q_off = meta["quatsByteOffset"]
    q_len = meta["quatsByteLength"]
    h_off = meta["hipsByteOffset"]
    h_len = meta["hipsByteLength"]
    q_scale = float(meta["quatScale"])

    assert bone_count == len(TARGET_BONES) == 21
    assert q_len == total_frames * bone_count * 4 * 2
    assert h_len == total_frames * 3 * 4
    assert h_off % 4 == 0
    assert h_off + h_len == len(bin_bytes)
    assert len(bin_bytes) < 260 * 1024, f"Pack size {len(bin_bytes)} exceeds 260 KB limit!"

    quats_i16 = struct.unpack_from(f"<{total_frames * bone_count * 4}h", bin_bytes, q_off)
    hips_f32 = struct.unpack_from(f"<{total_frames * 3}f", bin_bytes, h_off)

    # 1. Unit norms & zero NaNs across every single frame and bone
    max_norm_err = 0.0
    for i in range(0, len(quats_i16), 4):
        x, y, z, w = (quats_i16[i + k] / q_scale for k in range(4))
        n = math.sqrt(x * x + y * y + z * z + w * w)
        err = abs(n - 1.0)
        if err > max_norm_err:
            max_norm_err = err
        assert err < 0.002, f"Non-unit quaternion at idx {i}: norm={n}"

    for v in hips_f32:
        assert math.isfinite(v), f"Non-finite hips value: {v}"

    # 2. Exact world-rotation-delta fidelity check across ALL 30 clips x 1,200 frames x 20 bones
    # Compare decoded target Wt(t)[b] * Wt_rest[b]^-1 (in glTF space) vs source Ws(t)[b] * Ws_rest[b]^-1
    max_retarget_deg = 0.0
    worst_retarget = ""
    for clip_id, pack, src_name, loop in CURATED_CLIPS:
        src = ual1 if pack == "UAL1" else ual2
        bmap = BONE_MAP_UAL1 if pack == "UAL1" else BONE_MAP_UAL2
        anim = src.get_animation(src_name)
        rot_ch: Dict[int, Tuple[List[float], list, str]] = {}
        dur = 0.0
        for ch in anim["channels"]:
            ni = ch["target"].get("node")
            if ni is None:
                continue
            s = anim["samplers"][ch["sampler"]]
            ts = src.read_accessor(s["input"])
            if ts:
                dur = max(dur, float(ts[-1]))
            if ch["target"]["path"] == "rotation":
                rot_ch[ni] = (ts, src.read_accessor(s["output"]), s.get("interpolation", "LINEAR"))

        cmeta = meta["clips"][clip_id]
        fc = cmeta["frameCount"]
        foff = cmeta["frameOffset"]
        for fi in range(fc):
            t = (fi / fc) * dur if loop else (fi / (fc - 1)) * dur
            gf = foff + fi
            # Compute source world rot for each mapped bone
            src_wr: Dict[str, Quat] = {}
            tgt_wr: Dict[str, Quat] = {}
            for bi, bname in enumerate(TARGET_BONES):
                si = src.name_to_idx[bmap[bname]]
                ti = tgt.name_to_idx[bname]
                if bi == 0:
                    src_wr[bname] = src.rest_world_rot[si]
                    tgt_wr[bname] = tgt.rest_world_rot[ti]
                    continue
                sp_name = src.nodes[src.parent[si]]["name"]
                tp_name = tgt.nodes[tgt.parent[ti]]["name"]
                # Find mapped parent name
                # (all mapped bones have their parent in TARGET_BONES)
                p_bname = tp_name
                assert bmap[p_bname] == sp_name
                qs = sample_channel(rot_ch[si][0], rot_ch[si][1], t, rot_ch[si][2], True) if si in rot_ch else src.rest_local_rot[si]
                src_wr[bname] = q_norm(q_mul(src_wr[p_bname], qs))

                base_q = (gf * bone_count + bi) * 4
                ldq = q_norm((
                    quats_i16[base_q] / q_scale,
                    quats_i16[base_q + 1] / q_scale,
                    quats_i16[base_q + 2] / q_scale,
                    quats_i16[base_q + 3] / q_scale,
                ))
                qt = q_norm(q_mul(tgt.rest_local_rot[ti], ldq))
                tgt_wr[bname] = q_norm(q_mul(tgt_wr[p_bname], qt))

                d_src = q_mul(src_wr[bname], q_conj(src.rest_world_rot[si]))
                d_tgt = q_mul(tgt_wr[bname], q_conj(tgt.rest_world_rot[ti]))
                ang = math.degrees(2.0 * math.acos(min(1.0, abs(q_dot(d_src, d_tgt)))))
                if ang > max_retarget_deg:
                    max_retarget_deg = ang
                    worst_retarget = f"{clip_id}[f={fi}].{bname}"

    assert max_retarget_deg < 0.15, f"Retarget fidelity exceeded 0.15 deg: {max_retarget_deg:.4f} deg at {worst_retarget}"

    print("\n=== VERIFICATION: BINARY INTEGRITY & RETARGET FIDELITY ===")
    print(f"  Binary size        : {len(bin_bytes):,} bytes ({len(bin_bytes)/1024:.1f} KB)")
    print(f"  Total clips        : {len(meta['clips'])}")
    print(f"  Total frames       : {total_frames} @ {meta['fps']} fps")
    print(f"  Max |norm - 1|     : {max_norm_err:.6f} (zero NaNs/Infs)")
    print(f"  Max world delta err: {max_retarget_deg:.4f} deg across all {len(CURATED_CLIPS)} retargeted clips x 20 bones ({worst_retarget})")

    # 3. Identity / T-pose check
    fk_tpose = evaluate_target_fk(tgt, [Q_IDENT] * 21, (0.0, 0.0, 0.0))
    arm_r_t = v_norm(v_sub(fk_tpose["LowerArm.R"][0], fk_tpose["UpperArm.R"][0]))
    leg_l_t = v_norm(v_sub(fk_tpose["LowerLeg.L"][0], fk_tpose["UpperLeg.L"][0]))
    print("\n=== VERIFICATION: T-POSE IDENTITY (rig.root space: -Z fwd, +Y up, +X right) ===")
    print(f"  T-Pose UpperArm.R dir = ({arm_r_t[0]:+.3f}, {arm_r_t[1]:+.3f}, {arm_r_t[2]:+.3f})  [expect (+1, 0, 0) right]")
    print(f"  T-Pose UpperLeg.L dir = ({leg_l_t[0]:+.3f}, {leg_l_t[1]:+.3f}, {leg_l_t[2]:+.3f})  [expect ( 0,-1, 0) down]")
    assert arm_r_t[0] > 0.98 and abs(arm_r_t[1]) < 0.05
    assert leg_l_t[1] < -0.98

    def get_frame(clip_id: str, frac: float) -> Tuple[List[Quat], Vec3, int]:
        c = meta["clips"][clip_id]
        f = min(c["frameCount"] - 1, max(0, int(round(frac * (c["frameCount"] - 1)))))
        gf = c["frameOffset"] + f
        qs: List[Quat] = []
        base_q = gf * bone_count * 4
        for bi in range(bone_count):
            off = base_q + bi * 4
            qs.append(q_norm((
                quats_i16[off] / q_scale,
                quats_i16[off + 1] / q_scale,
                quats_i16[off + 2] / q_scale,
                quats_i16[off + 3] / q_scale,
            )))
        base_h = gf * 3
        hp = (hips_f32[base_h], hips_f32[base_h + 1], hips_f32[base_h + 2])
        return qs, hp, f

    # 4. Limb-direction & foot-height sanity check across key clips
    print("\n=== VERIFICATION: WORLD-SPACE LIMB DIRECTIONS IN rig.root (-Z fwd, +Y up, +X right) ===")
    checks = [
        ("idle", [0.0, 0.5]),
        ("walk", [0.0, 0.25, 0.5, 0.75]),
        ("sword_a", [0.0, 0.3, 0.5, 0.8]),
        ("dance", [0.0, 0.25, 0.5, 0.75]),
        ("sit", [0.0, 0.5]),
        ("fold_arms", [0.0]),
    ]
    for cid, fracs in checks:
        print(f"\n  [{cid}] (frames={meta['clips'][cid]['frameCount']}, dur={meta['clips'][cid]['duration']:.3f}s)")
        for frac in fracs:
            qs, hp, fi = get_frame(cid, frac)
            fk = evaluate_target_fk(tgt, qs, hp)
            arm_r = v_norm(v_sub(fk["LowerArm.R"][0], fk["UpperArm.R"][0]))
            fore_r = v_norm(v_sub(fk["Hand.R"][0], fk["LowerArm.R"][0]))
            leg_l = v_norm(v_sub(fk["LowerLeg.L"][0], fk["UpperLeg.L"][0]))
            leg_r = v_norm(v_sub(fk["LowerLeg.R"][0], fk["UpperLeg.R"][0]))
            foot_l_y = fk["Foot.L"][0][1]
            foot_r_y = fk["Foot.R"][0][1]
            print(
                f"    f={fi:2d} ({frac:4.2f}): "
                f"UpperArm.R=({arm_r[0]:+.2f},{arm_r[1]:+.2f},{arm_r[2]:+.2f}) "
                f"ForeArm.R=({fore_r[0]:+.2f},{fore_r[1]:+.2f},{fore_r[2]:+.2f}) "
                f"UpperLeg.L=({leg_l[0]:+.2f},{leg_l[1]:+.2f},{leg_l[2]:+.2f}) "
                f"UpperLeg.R=({leg_r[0]:+.2f},{leg_r[1]:+.2f},{leg_r[2]:+.2f}) "
                f"FootY=(L:{foot_l_y:+.2f},R:{foot_r_y:+.2f}) HipsD=({hp[0]:+.2f},{hp[1]:+.2f},{hp[2]:+.2f})"
            )

    # Hard mathematical assertions proving limbs point the right way:
    # A) Idle: UpperArm.R hangs DOWN (y < -0.75), legs point DOWN (y < -0.85), feet grounded (0..0.08m)
    qs_idle, hp_idle, _ = get_frame("idle", 0.0)
    fk_idle = evaluate_target_fk(tgt, qs_idle, hp_idle)
    arm_r_idle = v_norm(v_sub(fk_idle["LowerArm.R"][0], fk_idle["UpperArm.R"][0]))
    leg_l_idle = v_norm(v_sub(fk_idle["LowerLeg.L"][0], fk_idle["UpperLeg.L"][0]))
    leg_r_idle = v_norm(v_sub(fk_idle["LowerLeg.R"][0], fk_idle["UpperLeg.R"][0]))
    assert arm_r_idle[1] < -0.75, f"Idle arm not hanging down! dir={arm_r_idle}"
    assert leg_l_idle[1] < -0.85 and leg_r_idle[1] < -0.90, f"Idle legs not down! L={leg_l_idle} R={leg_r_idle}"
    assert 0.0 <= fk_idle["Foot.L"][0][1] <= 0.08 and 0.0 <= fk_idle["Foot.R"][0][1] <= 0.08

    # B) Walk: UpperLeg.L and UpperLeg.R swing opposite forward (-Z) and back (+Z), arms counter-swing
    walk_leg_l_z = []
    walk_leg_r_z = []
    walk_arm_r_z = []
    for k in range(meta["clips"]["walk"]["frameCount"]):
        qs_w, hp_w, _ = get_frame("walk", k / max(1, meta["clips"]["walk"]["frameCount"] - 1))
        fk_w = evaluate_target_fk(tgt, qs_w, hp_w)
        walk_leg_l_z.append(v_norm(v_sub(fk_w["LowerLeg.L"][0], fk_w["UpperLeg.L"][0]))[2])
        walk_leg_r_z.append(v_norm(v_sub(fk_w["LowerLeg.R"][0], fk_w["UpperLeg.R"][0]))[2])
        walk_arm_r_z.append(v_norm(v_sub(fk_w["LowerArm.R"][0], fk_w["UpperArm.R"][0]))[2])
    assert min(walk_leg_l_z) < -0.40 and max(walk_leg_l_z) > 0.05
    assert min(walk_leg_r_z) < -0.40 and max(walk_leg_r_z) > 0.15
    assert min(walk_arm_r_z) < -0.05 and max(walk_arm_r_z) > 0.30

    # C) Sit: Both thighs extend strongly FORWARD (-Z < -0.90) and Hips drops (dy < -0.25)
    qs_sit, hp_sit, _ = get_frame("sit", 0.0)
    fk_sit = evaluate_target_fk(tgt, qs_sit, hp_sit)
    leg_l_sit = v_norm(v_sub(fk_sit["LowerLeg.L"][0], fk_sit["UpperLeg.L"][0]))
    leg_r_sit = v_norm(v_sub(fk_sit["LowerLeg.R"][0], fk_sit["UpperLeg.R"][0]))
    assert leg_l_sit[2] < -0.90 and leg_r_sit[2] < -0.90, f"Sit thighs not forward! L={leg_l_sit} R={leg_r_sit}"
    assert hp_sit[1] < -0.25, f"Sit hips did not drop! hp={hp_sit}"

    # D) Sword_A: Hand.R swings strongly forward (-Z) in front of Chest during strike
    sword_fwd = []
    for k in range(meta["clips"]["sword_a"]["frameCount"]):
        qs_s, hp_s, _ = get_frame("sword_a", k / max(1, meta["clips"]["sword_a"]["frameCount"] - 1))
        fk_s = evaluate_target_fk(tgt, qs_s, hp_s)
        reach = v_sub(fk_s["Hand.R"][0], fk_s["Chest"][0])
        sword_fwd.append(-reach[2])  # positive = in front of chest (-Z)
    assert max(sword_fwd) > 0.25, f"Sword_A hand did not slash forward (-Z)! max_fwd={max(sword_fwd):.2f}"

    # E) Fold Arms: ForeArm.R crosses to left (-X < -0.80) in front of chest
    qs_fa, hp_fa, _ = get_frame("fold_arms", 0.0)
    fk_fa = evaluate_target_fk(tgt, qs_fa, hp_fa)
    fore_r_fa = v_norm(v_sub(fk_fa["Hand.R"][0], fk_fa["LowerArm.R"][0]))
    assert fore_r_fa[0] < -0.80, f"Fold_arms ForeArm.R not crossing left! dir={fore_r_fa}"

    # F) Dance: hips sway side-to-side while feet stay grounded (< 0.10m)
    dance_hx = []
    for k in range(meta["clips"]["dance"]["frameCount"]):
        qs_d, hp_d, _ = get_frame("dance", k / max(1, meta["clips"]["dance"]["frameCount"] - 1))
        fk_d = evaluate_target_fk(tgt, qs_d, hp_d)
        dance_hx.append(hp_d[0])
        assert fk_d["Foot.L"][0][1] < 0.12 and fk_d["Foot.R"][0][1] < 0.12
    assert min(dance_hx) < -0.04 and max(dance_hx) > 0.04

    # 5. Tactical stance clips verification (slide, prone_idle, prone_crawl)
    print("\n=== VERIFICATION: TACTICAL STANCE CLIPS (slide, prone_idle, prone_crawl) ===")
    tactical_prints = [
        ("slide", [0.0, 0.25, 0.5, 0.75]),
        ("prone_idle", [0.0, 0.25, 0.5, 0.75]),
        ("prone_crawl", [0.0, 0.25, 0.5, 0.75]),
    ]
    for cid, fracs in tactical_prints:
        cmeta = meta["clips"][cid]
        print(f"\n  [{cid}] (frames={cmeta['frameCount']}, dur={cmeta['duration']:.3f}s, loop={cmeta['loop']})")
        for frac in fracs:
            qs, hp, fi = get_frame(cid, frac)
            fk = evaluate_target_fk(tgt, qs, hp)
            d_head = q_mul(fk["Head"][1], q_conj(fk_tpose["Head"][1]))
            gaze = q_rot(d_head, (0.0, 0.0, -1.0))
            leg_l = v_norm(v_sub(fk["LowerLeg.L"][0], fk["UpperLeg.L"][0]))
            leg_r = v_norm(v_sub(fk["LowerLeg.R"][0], fk["UpperLeg.R"][0]))
            arm_l = v_norm(v_sub(fk["LowerArm.L"][0], fk["UpperArm.L"][0]))
            arm_r = v_norm(v_sub(fk["LowerArm.R"][0], fk["UpperArm.R"][0]))
            min_y = min(fk[bn][0][1] for bn in TARGET_BONES if bn != "Root")
            print(
                f"    f={fi:2d} ({frac:4.2f}): HipsY={fk['Hips'][0][1]:.3f} HeadY={fk['Head'][0][1]:.3f} "
                f"Gaze=({gaze[0]:+.2f},{gaze[1]:+.2f},{gaze[2]:+.2f}) "
                f"ArmZ=(L:{arm_l[2]:+.2f},R:{arm_r[2]:+.2f}) HandZ=(L:{fk['Hand.L'][0][2]:+.2f},R:{fk['Hand.R'][0][2]:+.2f}) "
                f"LegZ=(L:{leg_l[2]:+.2f},R:{leg_r[2]:+.2f}) "
                f"KneeY=(L:{fk['LowerLeg.L'][0][1]:.2f},R:{fk['LowerLeg.R'][0][1]:.2f}) "
                f"FootY=(L:{fk['Foot.L'][0][1]:.2f},R:{fk['Foot.R'][0][1]:.2f}) minY={min_y:.3f}"
            )

    # G) Slide: low hips & feet >= 0.03m, leading right leg extended strongly forward (-Z < -0.85)
    slide_fc = meta["clips"]["slide"]["frameCount"]
    slide_min_y = 99.0
    for k in range(slide_fc):
        qs_sl, hp_sl, _ = get_frame("slide", k / max(1, slide_fc - 1))
        fk_sl = evaluate_target_fk(tgt, qs_sl, hp_sl)
        f_min_y = min(fk_sl[bn][0][1] for bn in TARGET_BONES if bn != "Root")
        slide_min_y = min(slide_min_y, f_min_y)
        assert f_min_y >= 0.03, f"Slide bone clipped near ground at f={k}: minY={f_min_y:.4f}"
        leg_r_sl = v_norm(v_sub(fk_sl["LowerLeg.R"][0], fk_sl["UpperLeg.R"][0]))
        assert leg_r_sl[2] < -0.85, f"Slide right leg not extended forward at f={k}: {leg_r_sl}"
        assert 0.03 <= fk_sl["Hips"][0][1] <= 0.14, f"Slide hips height unexpected at f={k}: {fk_sl['Hips'][0][1]:.3f}"

    # H) Prone Idle: grounded prone posture, forward gaze, hands propped forward, legs back, breathing motion
    pi_fc = meta["clips"]["prone_idle"]["frameCount"]
    pi_chest_y = []
    pi_min_y = 99.0
    for k in range(pi_fc):
        qs_p, hp_p, _ = get_frame("prone_idle", k / max(1, pi_fc - 1))
        fk_p = evaluate_target_fk(tgt, qs_p, hp_p)
        f_min_y = min(fk_p[bn][0][1] for bn in TARGET_BONES if bn != "Root")
        pi_min_y = min(pi_min_y, f_min_y)
        assert f_min_y >= 0.03, f"prone_idle clipped below 0.03m at f={k}: minY={f_min_y:.4f}"
        assert 0.14 <= fk_p["Hips"][0][1] <= 0.22, f"prone_idle hipsY out of range: {fk_p['Hips'][0][1]:.3f}"
        assert 0.34 <= fk_p["Head"][0][1] <= 0.46, f"prone_idle headY out of range: {fk_p['Head'][0][1]:.3f}"
        gaze_p = q_rot(q_mul(fk_p["Head"][1], q_conj(fk_tpose["Head"][1])), (0.0, 0.0, -1.0))
        assert gaze_p[2] < -0.90, f"prone_idle head not looking forward (-Z): {gaze_p}"
        leg_l_p = v_norm(v_sub(fk_p["LowerLeg.L"][0], fk_p["UpperLeg.L"][0]))
        leg_r_p = v_norm(v_sub(fk_p["LowerLeg.R"][0], fk_p["UpperLeg.R"][0]))
        assert leg_l_p[2] > 0.85 and leg_r_p[2] > 0.85, f"prone_idle thighs not pointing back (+Z): L={leg_l_p} R={leg_r_p}"
        assert fk_p["Hand.L"][0][2] < fk_p["Chest"][0][2] - 0.15 and fk_p["Hand.R"][0][2] < fk_p["Chest"][0][2] - 0.15
        pi_chest_y.append(fk_p["Chest"][0][1])
    assert max(pi_chest_y) - min(pi_chest_y) > 0.010, "prone_idle missing breathing oscillation"

    # I) Prone Crawl: all 30 frames grounded, forward head gaze, legs always +Z, alternating contralateral crawl
    pc_fc = meta["clips"]["prone_crawl"]["frameCount"]
    pc_min_y = 99.0
    pc_hand_diff_z = []
    pc_knee_diff_z = []
    for k in range(pc_fc):
        qs_c, hp_c, _ = get_frame("prone_crawl", k / max(1, pc_fc - 1))
        fk_c = evaluate_target_fk(tgt, qs_c, hp_c)
        f_min_y = min(fk_c[bn][0][1] for bn in TARGET_BONES if bn != "Root")
        pc_min_y = min(pc_min_y, f_min_y)
        assert f_min_y >= 0.02, f"prone_crawl clipped below 0.02m at f={k}: minY={f_min_y:.4f}"
        assert 0.15 <= fk_c["Hips"][0][1] <= 0.22, f"prone_crawl hipsY out of range: {fk_c['Hips'][0][1]:.3f}"
        assert 0.34 <= fk_c["Head"][0][1] <= 0.46, f"prone_crawl headY out of range: {fk_c['Head'][0][1]:.3f}"
        gaze_c = q_rot(q_mul(fk_c["Head"][1], q_conj(fk_tpose["Head"][1])), (0.0, 0.0, -1.0))
        assert gaze_c[2] < -0.90, f"prone_crawl head not looking forward (-Z): {gaze_c}"
        leg_l_c = v_norm(v_sub(fk_c["LowerLeg.L"][0], fk_c["UpperLeg.L"][0]))
        leg_r_c = v_norm(v_sub(fk_c["LowerLeg.R"][0], fk_c["UpperLeg.R"][0]))
        assert leg_l_c[2] > 0.40 and leg_r_c[2] > 0.40, f"prone_crawl thigh stopped pointing back (+Z) at f={k}: L={leg_l_c} R={leg_r_c}"
        for aj in ("LowerArm.L", "Hand.L", "LowerArm.R", "Hand.R"):
            d_ha = v_len(v_sub(fk_c[aj][0], fk_c["Head"][0]))
            assert d_ha >= 0.18, f"prone_crawl {aj} too close to Head at f={k}: {d_ha:.3f}m"
        assert fk_c["Hand.L"][0][2] < fk_c["Chest"][0][2] - 0.10 and fk_c["Hand.R"][0][2] < fk_c["Chest"][0][2] - 0.10
        # Contralateral check: when Hand.R is further forward than Hand.L (hand_diff < 0),
        # LowerLeg.L should be drawn further forward than LowerLeg.R (knee_diff < 0)!
        pc_hand_diff_z.append(fk_c["Hand.R"][0][2] - fk_c["Hand.L"][0][2])
        pc_knee_diff_z.append(fk_c["LowerLeg.L"][0][2] - fk_c["LowerLeg.R"][0][2])
    assert min(pc_hand_diff_z) < -0.14 and max(pc_hand_diff_z) > 0.14, "prone_crawl arms not alternating reach"
    assert min(pc_knee_diff_z) < -0.12 and max(pc_knee_diff_z) > 0.12, "prone_crawl knees not alternating draw"
    # Verify contralateral correlation (positive dot product of Hand.R-Hand.L and Knee.L-Knee.R)
    contra_corr = sum(a * b for a, b in zip(pc_hand_diff_z, pc_knee_diff_z))
    assert contra_corr > 0.0, f"prone_crawl limbs are ipsilateral instead of contralateral! corr={contra_corr:.4f}"

    print(f"\n  Tactical stance clearances: slide minY={slide_min_y:.3f}m, prone_idle minY={pi_min_y:.3f}m, prone_crawl minY={pc_min_y:.3f}m")
    print("\n  ALL LIMB-DIRECTION, FIDELITY & INTEGRITY ASSERTIONS PASSED!")


# ---------------------------------------------------------------------------
# Main Baker Entrypoint
# ---------------------------------------------------------------------------

def bake(force_download: bool = False) -> None:
    ensure_sources_cached(force=force_download)

    print(f"Loading target skeleton: {TARGET_GLB}")
    tgt = GltfAsset(TARGET_GLB)
    for b in TARGET_BONES:
        if b not in tgt.name_to_idx:
            raise RuntimeError(f"Target bone '{b}' missing from {TARGET_GLB}")

    print("Loading UAL1 & UAL2 source libraries from /tmp/ual_cache ...")
    ual1 = GltfAsset(CACHE_DIR / "AnimationLibrary_Godot_Standard.gltf")
    ual2 = GltfAsset(CACHE_DIR / "UAL2_Standard.glb")

    # Verify A_TPose sanity (must match glTF bind pose -> identity localDeltaQ)
    for label, src, bmap in [("UAL1", ual1, BONE_MAP_UAL1), ("UAL2", ual2, BONE_MAP_UAL2)]:
        _, q_frames, _ = retarget_clip(src, tgt, bmap, "A_TPose", loop=False, fps=FPS)
        max_ang = 0.0
        for q in q_frames[0]:
            ang = math.degrees(2.0 * math.acos(min(1.0, abs(q[3]))))
            if ang > max_ang:
                max_ang = ang
        assert max_ang < 0.05, f"{label} A_TPose retarget was not identity: max_ang={max_ang:.3f} deg"
        print(f"  {label} A_TPose identity check: max_angle = {max_ang:.4f} deg [OK]")

    all_quats_i16: List[int] = []
    all_hips_f32: List[float] = []
    clips_meta: Dict[str, dict] = {}
    total_frames = 0

    def append_clip(
        clip_id: str,
        source_label: str,
        loop: bool,
        duration: float,
        q_frames: List[List[Quat]],
        h_frames: List[Vec3],
    ) -> None:
        nonlocal total_frames
        frame_count = len(q_frames)
        clips_meta[clip_id] = {
            "source": source_label,
            "frameOffset": total_frames,
            "frameCount": frame_count,
            "duration": round(duration, 4),
            "loop": loop,
        }
        for fi in range(frame_count):
            for q in q_frames[fi]:
                for comp in q:
                    iv = int(round(max(-1.0, min(1.0, comp)) * QUAT_SCALE))
                    all_quats_i16.append(max(-32767, min(32767, iv)))
            hx, hy, hz = h_frames[fi]
            all_hips_f32.extend((hx, hy, hz))
        total_frames += frame_count

    for clip_id, pack, src_name, loop in CURATED_CLIPS:
        src = ual1 if pack == "UAL1" else ual2
        bmap = BONE_MAP_UAL1 if pack == "UAL1" else BONE_MAP_UAL2
        duration, q_frames, h_frames = retarget_clip(src, tgt, bmap, src_name, loop=loop, fps=FPS)
        append_clip(clip_id, f"{pack}:{src_name}", loop, duration, q_frames, h_frames)

    for clip_id, source_label, loop, synth_fn in SYNTHESIZED_CLIPS:
        duration, q_frames, h_frames = synth_fn(tgt, fps=FPS)
        append_clip(clip_id, source_label, loop, duration, q_frames, h_frames)

    quats_bytes = struct.pack(f"<{len(all_quats_i16)}h", *all_quats_i16)
    pad_len = (4 - (len(quats_bytes) % 4)) % 4
    hips_bytes = struct.pack(f"<{len(all_hips_f32)}f", *all_hips_f32)
    bin_bytes = quats_bytes + (b"\x00" * pad_len) + hips_bytes

    meta = {
        "version": 1,
        "license": "CC0-1.0 (Quaternius Universal Animation Library 1 & 2, retargeted to Vibe Moto 21-bone rig)",
        "fps": FPS,
        "boneCount": len(TARGET_BONES),
        "bones": TARGET_BONES,
        "boneKeys": [normalize_bone_key(b) for b in TARGET_BONES],
        "upperBodyMask": UPPER_BODY_MASK,
        "totalFrames": total_frames,
        "quatScale": QUAT_SCALE,
        "quatsByteOffset": 0,
        "quatsByteLength": len(quats_bytes),
        "hipsByteOffset": len(quats_bytes) + pad_len,
        "hipsByteLength": len(hips_bytes),
        "hipsSpace": "root",
        "clips": clips_meta,
    }

    OUT_BIN.parent.mkdir(parents=True, exist_ok=True)
    OUT_BIN.write_bytes(bin_bytes)
    OUT_JSON.write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")

    print(f"\nWrote {OUT_BIN} ({len(bin_bytes):,} bytes)")
    print(f"Wrote {OUT_JSON} ({OUT_JSON.stat().st_size:,} bytes)")

    verify_baked_pack(tgt, ual1, ual2, meta, bin_bytes)


def main() -> None:
    parser = argparse.ArgumentParser(description="Bake CC0 UAL1+UAL2 humanoid animations for Vibe Moto")
    parser.add_argument("--force-download", action="store_true", help="Re-download UAL1/UAL2 into /tmp/ual_cache")
    args = parser.parse_args()
    bake(force_download=args.force_download)


if __name__ == "__main__":
    main()
