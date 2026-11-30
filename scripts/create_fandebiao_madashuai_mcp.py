#!/usr/bin/env python3
"""
Builds and exports two iconic stylized 3D rigged character models via the running
Blender 5.3+ MCP server (TCP 127.0.0.1:9876):
  - `public/models/avatar_10.glb` — 范德彪 (Fan Debiao: portly Victoria Entertainment boss,
    slicked-back pompadour, wide-frame gold-rimmed black shades, chunky Cuban gold chain,
    gold wristwatch, open burgundy suit with notched lapels & retro patterned shirt,
    dark dress trousers, polished black leather shoes)
  - `public/models/avatar_11.glb` — 马大帅 (Ma Dashuai: lean honest Northeast tough guy,
    classic navy-slate flat cap / newsboy cap, trim short hair, thick earnest eyebrows,
    90s olive-khaki vintage work jacket with turn-down collar, twin chest pockets &
    button placket, plain crewneck tee, durable coarse dark trousers, gum-rubber-soled
    vintage cloth / Jiefang shoes)

Both models strictly reuse the exact 21-bone `CharacterArmature` (names, hierarchy,
world anchors, orientation, and 95.8572 scale) from `public/models/avatar_5.glb`,
including `Grip.L` and `Grip.R` finger morph targets so walking, sprinting, riding,
and melee weapons deform cleanly with zero offset or distortion.

After exporting both GLBs in exact rest pose, the script leaves both characters
posed side-by-side in a lit studio showcase scene inside Blender and renders a
high-resolution dual preview PNG.

Usage:
  python3 scripts/create_fandebiao_madashuai_mcp.py [--preview /path/to/preview.png]
"""

from __future__ import annotations

import argparse
import json
import os
import socket
import sys

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(REPO_ROOT, "public", "models")
TEMPLATE_GLB = os.path.join(OUT_DIR, "avatar_5.glb")
DEFAULT_HOST = "127.0.0.1"
DEFAULT_PORT = 9876


def send_blender_mcp(code: str, host: str = DEFAULT_HOST, port: int = DEFAULT_PORT, timeout: float = 180.0) -> dict:
    """Executes Python code inside the live Blender 5.3+ MCP server over TCP."""
    payload = (json.dumps({"type": "execute", "code": code, "strict_json": False}) + "\0").encode("utf-8")
    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    sock.settimeout(timeout)
    try:
        sock.connect((host, port))
        sock.sendall(payload)
        buf = bytearray()
        while b"\0" not in buf:
            chunk = sock.recv(65536)
            if not chunk:
                break
            buf.extend(chunk)
    finally:
        sock.close()

    raw = bytes(buf.split(b"\0", 1)[0]).decode("utf-8", errors="replace").strip()
    if not raw:
        raise RuntimeError("Empty response from Blender MCP server")
    resp = json.loads(raw)
    if resp.get("status") != "ok":
        msg = resp.get("message", "Unknown Blender MCP error")
        stdout = resp.get("stdout", "")
        stderr = resp.get("stderr", "")
        raise RuntimeError(f"Blender MCP error:\n{msg}\nSTDOUT:\n{stdout}\nSTDERR:\n{stderr}")
    return resp


BLENDER_BUILD_CODE = r'''
import math
import os
import bpy
import bmesh
from mathutils import Euler, Matrix, Vector

OUT_DIR = __OUT_DIR__
TEMPLATE_GLB = __TEMPLATE_GLB__
PREVIEW_PATH = __PREVIEW_PATH__


def srgb_to_linear(c: float) -> float:
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_lin(hex_int: int) -> tuple[float, float, float, float]:
    r = ((hex_int >> 16) & 0xFF) / 255.0
    g = ((hex_int >> 8) & 0xFF) / 255.0
    b = (hex_int & 0xFF) / 255.0
    return (srgb_to_linear(r), srgb_to_linear(g), srgb_to_linear(b), 1.0)


def hex_rgb_lin(hex_int: int) -> tuple[float, float, float]:
    r, g, b, _ = hex_lin(hex_int)
    return (r, g, b)


def clamp01(x: float) -> float:
    return 0.0 if x < 0.0 else (1.0 if x > 1.0 else x)


def smoothstep(e0: float, e1: float, x: float) -> float:
    if abs(e1 - e0) < 1e-7:
        return 1.0 if x >= e1 else 0.0
    t = clamp01((x - e0) / (e1 - e0))
    return t * t * (3.0 - 2.0 * t)


def mix_rgb(a: tuple[float, float, float], b: tuple[float, float, float], t: float) -> tuple[float, float, float]:
    t = clamp01(t)
    return (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t)


def gauss(dx: float, dz: float, sx: float, sz: float) -> float:
    return math.exp(-0.5 * ((dx / sx) ** 2 + (dz / sz) ** 2))


def clear_scene_safe():
    """Clears all scene objects and orphan data-blocks without resetting Blender preferences."""
    if bpy.context.object and bpy.context.object.mode != "OBJECT":
        try:
            bpy.ops.object.mode_set(mode="OBJECT")
        except Exception:
            pass
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o, do_unlink=True)
    for col in list(bpy.data.collections):
        bpy.data.collections.remove(col)
    for m in list(bpy.data.meshes):
        bpy.data.meshes.remove(m)
    for a in list(bpy.data.armatures):
        bpy.data.armatures.remove(a)
    for mat in list(bpy.data.materials):
        bpy.data.materials.remove(mat)
    for cam in list(bpy.data.cameras):
        bpy.data.cameras.remove(cam)
    for lgt in list(bpy.data.lights):
        bpy.data.lights.remove(lgt)
    for crv in list(bpy.data.curves):
        bpy.data.curves.remove(crv)
    bpy.context.view_layer.update()


def make_mat(
    name: str,
    hex_color: int,
    metallic: float = 0.0,
    roughness: float = 0.56,
    coat: float = 0.0,
    emission_hex: int | None = None,
    emission_strength: float = 0.0,
) -> bpy.types.Material:
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)
    if bsdf:
        rgba = hex_lin(hex_color)
        bsdf.inputs["Base Color"].default_value = rgba
        bsdf.inputs["Metallic"].default_value = metallic
        bsdf.inputs["Roughness"].default_value = roughness
        if "Coat Weight" in bsdf.inputs:
            bsdf.inputs["Coat Weight"].default_value = coat
        if emission_hex is not None and emission_strength > 0.0:
            bsdf.inputs["Emission Color"].default_value = hex_lin(emission_hex)
            bsdf.inputs["Emission Strength"].default_value = emission_strength
        mat.diffuse_color = rgba
    return mat


def make_vcol_mat(name: str, roughness: float = 0.72, coat: float = 0.06) -> bpy.types.Material:
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)
    if bsdf:
        vcol = nt.nodes.new("ShaderNodeVertexColor")
        vcol.layer_name = "Col"
        nt.links.new(vcol.outputs["Color"], bsdf.inputs["Base Color"])
        bsdf.inputs["Metallic"].default_value = 0.0
        bsdf.inputs["Roughness"].default_value = roughness
        if "Coat Weight" in bsdf.inputs:
            bsdf.inputs["Coat Weight"].default_value = coat
    return mat


def apply_modifiers_to_mesh(obj: bpy.types.Object) -> bpy.types.Mesh:
    bpy.context.view_layer.update()
    deps = bpy.context.evaluated_depsgraph_get()
    eval_obj = obj.evaluated_get(deps)
    new_mesh = bpy.data.meshes.new_from_object(eval_obj, preserve_all_data_layers=True, depsgraph=deps)
    old_mesh = obj.data
    obj.modifiers.clear()
    obj.data = new_mesh
    if old_mesh and old_mesh.users == 0:
        bpy.data.meshes.remove(old_mesh)
    return new_mesh


def set_smooth_all(mesh: bpy.types.Mesh, smooth: bool = True):
    mesh.polygons.foreach_set("use_smooth", [smooth] * len(mesh.polygons))
    mesh.update()


def load_clean_armature() -> tuple[bpy.types.Object, dict[str, Vector]]:
    clear_scene_safe()
    bpy.ops.import_scene.gltf(filepath=TEMPLATE_GLB)
    arm = None
    to_delete = []
    for o in list(bpy.data.objects):
        if o.type == "ARMATURE":
            arm = o
        elif o.type == "MESH":
            to_delete.append(o)
    for o in to_delete:
        bpy.data.objects.remove(o, do_unlink=True)
    for m in list(bpy.data.meshes):
        if m.users == 0:
            bpy.data.meshes.remove(m)
    for mat in list(bpy.data.materials):
        if mat.users == 0:
            bpy.data.materials.remove(mat)

    assert arm is not None, f"Missing CharacterArmature in {TEMPLATE_GLB}"
    bpy.context.view_layer.update()
    anc: dict[str, Vector] = {}
    for b in arm.data.bones:
        anc[b.name] = (arm.matrix_world @ b.head_local).copy()
    return arm, anc


def export_avatar_glb(filename: str) -> dict:
    out_path = os.path.join(OUT_DIR, filename)
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        export_yup=True,
        export_apply=False,
        export_normals=True,
        export_texcoords=False,
        export_materials="EXPORT",
        export_skins=True,
        export_morph=True,
        export_morph_normal=True,
        export_all_influences=False,
        export_def_bones=False,
        export_animations=False,
    )
    total_verts = 0
    total_tris = 0
    bones = 0
    shape_keys = []
    for o in bpy.data.objects:
        if o.type == "MESH":
            total_verts += len(o.data.vertices)
            total_tris += len(o.data.polygons)
            if o.data.shape_keys:
                shape_keys.extend(k.name for k in o.data.shape_keys.key_blocks)
        elif o.type == "ARMATURE":
            bones = len(o.data.bones)
    kb = round(os.path.getsize(out_path) / 1024.0, 1)
    print(f"Exported {filename}: {kb} KB | bones={bones} verts={total_verts} tris={total_tris} morphs={shape_keys}")
    return {
        "file": out_path,
        "size_kb": kb,
        "bones": bones,
        "verts": total_verts,
        "tris": total_tris,
        "morphs": shape_keys,
    }


def make_shoe_loft(cx: float, stations: list[tuple[float, float, float, float]], n_s: int = 18, toe_taper: float = 0.04) -> bmesh.types.BMesh:
    """Watertight rounded shoe loft from (z, half_x, y_front, y_back) cross-sections."""
    bm_s = bmesh.new()
    rings_s = []
    for zs, hx, yf, yb in stations:
        yc = 0.5 * (yf + yb)
        hy = 0.5 * (yb - yf)
        ring = []
        for k in range(n_s):
            a = (2.0 * math.pi * k) / n_s
            ca, sa = math.cos(a), math.sin(a)
            w_tap = 1.0 + (toe_taper if sa < 0 else -0.08) * abs(sa)
            ring.append(bm_s.verts.new((cx + ca * hx * w_tap, yc + sa * hy, zs)))
        rings_s.append(ring)
    for r in range(len(rings_s) - 1):
        for k in range(n_s):
            k2 = (k + 1) % n_s
            bm_s.faces.new((rings_s[r][k], rings_s[r][k2], rings_s[r + 1][k2], rings_s[r + 1][k]))
    z0, _, yf0, yb0 = stations[0]
    v_bot = bm_s.verts.new((cx, 0.5 * (yf0 + yb0), z0))
    z1, _, yf1, yb1 = stations[-1]
    v_top = bm_s.verts.new((cx, 0.5 * (yf1 + yb1), z1))
    for k in range(n_s):
        k2 = (k + 1) % n_s
        bm_s.faces.new((rings_s[0][k2], rings_s[0][k], v_bot))
        bm_s.faces.new((rings_s[-1][k], rings_s[-1][k2], v_top))
    return bm_s


class OrganicAvatarBuilder:
    """
    Seamless organic body + sculpted head + Catmull-Clark SUBSURF tailored garments & props
    + Grip.L/Grip.R morphable articulated hands bound to the exact 21-bone CharacterArmature.
    """

    def __init__(self, arm: bpy.types.Object, anc: dict[str, Vector]):
        self.arm = arm
        self.anc = anc
        self.body_bm = bmesh.new()
        self.prop_parts: list[tuple[bpy.types.Object, object]] = []
        self.morph_parts: list[tuple[list[Vector], list[Vector], list[Vector], list[tuple[int, ...]], bpy.types.Material, object]] = []
        self.shoulder_rx: float = 0.24
        self.arm_r: float = 0.090

    def _merge_body(self, tmp: bmesh.types.BMesh):
        bmesh.ops.recalc_face_normals(tmp, faces=tmp.faces)
        vmap = {}
        for v in tmp.verts:
            vmap[v.index] = self.body_bm.verts.new(v.co)
        self.body_bm.verts.ensure_lookup_table()
        for f in tmp.faces:
            try:
                self.body_bm.faces.new([vmap[v.index] for v in f.verts])
            except ValueError:
                pass
        tmp.free()

    def body_sphere(self, loc: Vector, scale: tuple[float, float, float], rot: tuple[float, float, float] = (0.0, 0.0, 0.0), segs: int = 22, rings: int = 14):
        tmp = bmesh.new()
        bmesh.ops.create_uvsphere(tmp, u_segments=segs, v_segments=rings, radius=1.0)
        m = Matrix.Translation(loc) @ Euler(rot, "XYZ").to_matrix().to_4x4() @ Matrix.Diagonal((scale[0], scale[1], scale[2], 1.0))
        bmesh.ops.transform(tmp, matrix=m, verts=tmp.verts)
        self._merge_body(tmp)

    def body_tube(self, points: list[Vector], radii: list[float], segs: int = 16, flat_z: float = 1.0):
        tmp = bmesh.new()
        rings = []
        n = len(points)
        tang0 = (points[1] - points[0]).normalized()
        ref = Vector((1, 0, 0)) if abs(tang0.x) < 0.85 else Vector((0, 0, 1))
        u = tang0.cross(ref).normalized()
        v = tang0.cross(u).normalized()
        for i in range(n):
            if i == 0:
                tang = (points[1] - points[0]).normalized()
            elif i == n - 1:
                tang = (points[-1] - points[-2]).normalized()
            else:
                tang = (points[i + 1] - points[i - 1]).normalized()
            u = u - tang * u.dot(tang)
            if u.length < 1e-5:
                ref = Vector((1, 0, 0)) if abs(tang.x) < 0.85 else Vector((0, 0, 1))
                u = tang.cross(ref)
            u.normalize()
            v = tang.cross(u).normalized()
            rad = radii[i]
            ring = []
            for k in range(segs):
                a = (2.0 * math.pi * k) / segs
                d = (u * math.cos(a) + v * math.sin(a)) * rad
                d.z *= flat_z
                ring.append(tmp.verts.new(points[i] + d))
            rings.append(ring)
        for i in range(n - 1):
            r0, r1 = rings[i], rings[i + 1]
            for k in range(segs):
                k2 = (k + 1) % segs
                tmp.faces.new((r0[k], r0[k2], r1[k2], r1[k]))
        tmp.faces.new(list(reversed(rings[0])))
        tmp.faces.new(rings[-1])
        self._merge_body(tmp)
        self.body_sphere(points[0], (radii[0], radii[0], radii[0] * flat_z), segs=12, rings=8)
        self.body_sphere(points[-1], (radii[-1], radii[-1], radii[-1] * flat_z), segs=12, rings=8)

    def body_loft(self, z_rx_ry_yoff: list[tuple[float, float, float, float]], segs: int = 30):
        for i in range(len(z_rx_ry_yoff) - 1):
            z0, rx0, _, _ = z_rx_ry_yoff[i]
            z1, rx1, _, _ = z_rx_ry_yoff[i + 1]
            if z0 <= 1.374 <= z1:
                t = (1.374 - z0) / max(1e-5, z1 - z0)
                self.shoulder_rx = rx0 + (rx1 - rx0) * t
                break
        tmp = bmesh.new()
        rings = []
        for z, rx, ry, yoff in z_rx_ry_yoff:
            ring = []
            for k in range(segs):
                a = (2.0 * math.pi * k) / segs
                ring.append(tmp.verts.new((math.cos(a) * rx, yoff + math.sin(a) * ry, z)))
            rings.append(ring)
        for i in range(len(rings) - 1):
            r0, r1 = rings[i], rings[i + 1]
            for k in range(segs):
                k2 = (k + 1) % segs
                tmp.faces.new((r0[k], r0[k2], r1[k2], r1[k]))
        z0, _, _, y0 = z_rx_ry_yoff[0]
        vb = tmp.verts.new((0.0, y0, z0 - 0.04))
        for k in range(segs):
            tmp.faces.new((rings[0][(k + 1) % segs], rings[0][k], vb))
        z1, _, _, y1 = z_rx_ry_yoff[-1]
        vt = tmp.verts.new((0.0, y1, z1 + 0.04))
        for k in range(segs):
            tmp.faces.new((rings[-1][k], rings[-1][(k + 1) % segs], vt))
        self._merge_body(tmp)

    @staticmethod
    def _build_capsule_verts_faces(pts: list[Vector], rads: list[float], segs: int = 12) -> tuple[list[Vector], list[tuple[int, ...]]]:
        d0 = (pts[1] - pts[0]).normalized()
        d1 = (pts[-1] - pts[-2]).normalized()
        full_pts = [
            pts[0] - d0 * (rads[0] * 0.72),
            pts[0] - d0 * (rads[0] * 0.32),
            *pts,
            pts[-1] + d1 * (rads[-1] * 0.38),
            pts[-1] + d1 * (rads[-1] * 0.78),
        ]
        full_rads = [rads[0] * 0.52, rads[0] * 0.88, *rads, rads[-1] * 0.86, rads[-1] * 0.50]
        verts: list[Vector] = []
        rings: list[list[int]] = []
        m = len(full_pts)
        tang0 = (full_pts[1] - full_pts[0]).normalized()
        ref = Vector((0.0, 1.0, 0.0)) if abs(tang0.y) < 0.85 else Vector((0.0, 0.0, 1.0))
        u = tang0.cross(ref).normalized()
        v = tang0.cross(u).normalized()
        for i in range(m):
            if i == 0:
                tang = (full_pts[1] - full_pts[0]).normalized()
            elif i == m - 1:
                tang = (full_pts[-1] - full_pts[-2]).normalized()
            else:
                tang = (full_pts[i + 1] - full_pts[i - 1]).normalized()
            u = u - tang * u.dot(tang)
            if u.length < 1e-5:
                ref = Vector((0.0, 1.0, 0.0)) if abs(tang.y) < 0.85 else Vector((0.0, 0.0, 1.0))
                u = tang.cross(ref)
            u.normalize()
            v = tang.cross(u).normalized()
            r = full_rads[i]
            ring = []
            for k in range(segs):
                a = (2.0 * math.pi * k) / segs
                verts.append(full_pts[i] + (u * math.cos(a) + v * math.sin(a)) * r)
                ring.append(len(verts) - 1)
            rings.append(ring)
        p_start = len(verts)
        verts.append(pts[0] - d0 * (rads[0] * 0.96))
        p_end = len(verts)
        verts.append(pts[-1] + d1 * (rads[-1] * 0.98))
        faces: list[tuple[int, ...]] = []
        for i in range(m - 1):
            r0, r1 = rings[i], rings[i + 1]
            for k in range(segs):
                k2 = (k + 1) % segs
                faces.append((r0[k], r0[k2], r1[k2], r1[k]))
        for k in range(segs):
            k2 = (k + 1) % segs
            faces.append((rings[0][k2], rings[0][k], p_start))
            faces.append((rings[-1][k], rings[-1][k2], p_end))
        return verts, faces

    def add_seamless_arms(
        self,
        r_sh: float = 0.092,
        r_el: float = 0.078,
        r_wr: float = 0.048,
        hand_hex: int = 0xE2AA86,
        hand_scale: float = 0.96,
    ):
        self.arm_r = r_sh
        for side in ("L", "R"):
            sgn = 1.0 if side == "L" else -1.0
            p_in = Vector((sgn * 0.12, -0.055, 1.365))
            p_sh = self.anc[f"UpperArm.{side}"]
            p_el = self.anc[f"LowerArm.{side}"]
            p_ha = self.anc[f"Hand.{side}"]
            w_rad = min(r_wr, 0.054)
            self.body_tube(
                [p_in, p_sh, p_sh.lerp(p_el, 0.5), p_el, p_el.lerp(p_ha, 0.52), p_ha],
                [r_sh * 1.06, r_sh, (r_sh + r_el) * 0.52, r_el, (r_el + w_rad) * 0.50, w_rad],
                segs=16,
            )
        self.add_sculpted_hands(hand_hex=hand_hex, scale=hand_scale)

    def add_sculpted_hands(self, hand_hex: int, scale: float = 0.96):
        m_hand = make_mat(f"hand_mat_{hand_hex:06x}", hand_hex, roughness=0.58, coat=0.06)
        GRIP_R = 0.031 * scale
        for side in ("L", "R"):
            sgn = 1.0 if side == "L" else -1.0
            p_ha = self.anc[f"Hand.{side}"]
            bone_hand = f"Hand.{side}"
            bone_low = f"LowerArm.{side}"

            def hand_weight(co: Vector, bh=bone_hand, bl=bone_low, hx=abs(p_ha.x)):
                ax = abs(co.x)
                if ax < hx + 0.010:
                    t = smoothstep(hx - 0.028, hx + 0.010, ax)
                    return {bl: 1.0 - t, bh: t}
                return {bh: 1.0}

            self.prop_sphere(p_ha + Vector((sgn * 0.012 * scale, 0.0, 0.0)), (0.044 * scale, 0.048 * scale, 0.036 * scale), m_hand, hand_weight, segs=14, rings=10)
            palm_c = p_ha + Vector((sgn * 0.054 * scale, 0.0, -0.004 * scale))
            self.prop_box(palm_c, (0.094 * scale, 0.096 * scale, 0.042 * scale), m_hand, hand_weight, rot=(0.0, sgn * 0.14, 0.0), bevel=0.018 * scale, bevel_segs=2, subsurf=1)

            G = p_ha + Vector((sgn * 0.090 * scale, 0.0, -0.044 * scale))
            th_rads = [0.020 * scale, 0.0185 * scale, 0.0170 * scale, 0.0155 * scale, 0.0140 * scale]
            th_open = [
                p_ha + Vector((sgn * 0.024 * scale, -0.042 * scale, -0.008 * scale)),
                p_ha + Vector((sgn * 0.048 * scale, -0.062 * scale, -0.014 * scale)),
                p_ha + Vector((sgn * 0.072 * scale, -0.078 * scale, -0.022 * scale)),
                p_ha + Vector((sgn * 0.094 * scale, -0.090 * scale, -0.030 * scale)),
                p_ha + Vector((sgn * 0.112 * scale, -0.098 * scale, -0.038 * scale)),
            ]
            th_grip = [
                p_ha + Vector((sgn * 0.024 * scale, -0.044 * scale, -0.012 * scale)),
                G + Vector((-sgn * 0.036 * scale, -0.048 * scale, -0.018 * scale)),
                G + Vector((-sgn * 0.006 * scale, -0.048 * scale, -0.044 * scale)),
                G + Vector(( sgn * 0.028 * scale, -0.036 * scale, -0.046 * scale)),
                G + Vector(( sgn * 0.046 * scale, -0.016 * scale, -0.024 * scale)),
            ]
            v_th_open, f_th = self._build_capsule_verts_faces(th_open, th_rads, segs=10)
            v_th_grip, _ = self._build_capsule_verts_faces(th_grip, th_rads, segs=10)
            if side == "L":
                self.morph_parts.append((v_th_open, v_th_grip, v_th_open, f_th, m_hand, bone_hand))
            else:
                self.morph_parts.append((v_th_open, v_th_open, v_th_grip, f_th, m_hand, bone_hand))

            f_specs = [
                (-0.035, 0.105, 0.0142),
                (-0.012, 0.114, 0.0146),
                ( 0.012, 0.106, 0.0142),
                ( 0.035, 0.088, 0.0128),
            ]
            n_pts = 7
            for y_off, f_len, f_rad in f_specs:
                rads = [f_rad * scale * (1.0 - 0.24 * (i / (n_pts - 1))) for i in range(n_pts)]
                fan_y = y_off * 0.22
                pts_open = []
                p_kn = p_ha + Vector((sgn * 0.084 * scale, y_off * scale, -0.003 * scale))
                for i in range(n_pts):
                    t = i / (n_pts - 1)
                    pts_open.append(p_kn + Vector((sgn * f_len * t * scale, fan_y * t * scale, -0.026 * (t * t) * scale)))
                R_wrap = GRIP_R + f_rad * 0.88 * scale
                pts_grip = []
                for i in range(n_pts):
                    t = i / (n_pts - 1)
                    ang = math.radians(102.0 - t * 240.0)
                    pts_grip.append(Vector((G.x + sgn * R_wrap * math.cos(ang), G.y + y_off * scale, G.z + R_wrap * math.sin(ang))))
                v_open, f_fin = self._build_capsule_verts_faces(pts_open, rads, segs=10)
                v_grip, _ = self._build_capsule_verts_faces(pts_grip, rads, segs=10)
                if side == "L":
                    self.morph_parts.append((v_open, v_grip, v_open, f_fin, m_hand, bone_hand))
                else:
                    self.morph_parts.append((v_open, v_open, v_grip, f_fin, m_hand, bone_hand))

    def add_trouser_legs(self, r_hip: float = 0.088, r_kn: float = 0.078, r_ank: float = 0.062, fullness: float = 1.0):
        """Clean straight tailored trouser legs stopped at ankle z=0.125 so crisp 3D shoes sit below."""
        safe_hip = min(r_hip, 0.090)
        for sgn, side in ((1.0, "L"), (-1.0, "R")):
            p_hip = self.anc[f"UpperLeg.{side}"]
            p_kn = self.anc[f"LowerLeg.{side}"]
            p_ft = self.anc[f"Foot.{side}"]
            p_ank = Vector((p_ft.x, p_ft.y, 0.125))
            self.body_tube(
                [p_hip + Vector((0.0, 0.0, 0.06)), p_hip, p_hip.lerp(p_kn, 0.5), p_kn, p_kn.lerp(p_ank, 0.56), p_ank],
                [safe_hip * 1.03, safe_hip, (safe_hip + r_kn) * 0.5, r_kn, (r_kn + r_ank) * 0.5, r_ank],
                segs=16,
            )
            # Front-to-back tailored trouser drape (expands in Y without narrowing X=0 inner-thigh clearance!)
            for dy_off in (-0.036 * fullness, 0.036 * fullness):
                self.body_tube(
                    [
                        p_hip + Vector((sgn * 0.010, dy_off * 1.12, -0.01)),
                        p_hip.lerp(p_kn, 0.45) + Vector((sgn * 0.012, dy_off * 1.0, 0.0)),
                        p_kn + Vector((sgn * 0.010, dy_off * 0.85, 0.0)),
                        p_kn.lerp(p_ank, 0.78) + Vector((sgn * 0.008, dy_off * 0.65, 0.0)),
                    ],
                    [0.072 * fullness, 0.068 * fullness, 0.062 * fullness, 0.050 * fullness],
                    segs=12,
                )

    def _add_prop_bm(self, bm: bmesh.types.BMesh, mat: bpy.types.Material, weight_spec, subsurf: int = 1, smooth: bool = True, edge_split_deg: float | None = None):
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        mesh = bpy.data.meshes.new(f"Prop_{len(self.prop_parts)}")
        bm.to_mesh(mesh)
        bm.free()
        mesh.materials.append(mat)
        set_smooth_all(mesh, smooth)
        obj = bpy.data.objects.new(mesh.name, mesh)
        bpy.context.scene.collection.objects.link(obj)
        if subsurf > 0:
            m = obj.modifiers.new("Subsurf", "SUBSURF")
            m.levels = subsurf
            m.render_levels = subsurf
            m.subdivision_type = "CATMULL_CLARK"
        if edge_split_deg is not None:
            es = obj.modifiers.new("EdgeSplit", "EDGE_SPLIT")
            es.use_edge_angle = True
            es.split_angle = math.radians(edge_split_deg)
        if obj.modifiers:
            apply_modifiers_to_mesh(obj)
            set_smooth_all(obj.data, smooth)
        self.prop_parts.append((obj, weight_spec))

    def prop_sphere(self, loc: Vector, scale: tuple[float, float, float], mat: bpy.types.Material, weight, rot: tuple[float, float, float] = (0.0, 0.0, 0.0), segs: int = 20, rings: int = 12):
        bm = bmesh.new()
        bmesh.ops.create_uvsphere(bm, u_segments=segs, v_segments=rings, radius=1.0)
        m = Matrix.Translation(loc) @ Euler(rot, "XYZ").to_matrix().to_4x4() @ Matrix.Diagonal((scale[0], scale[1], scale[2], 1.0))
        bmesh.ops.transform(bm, matrix=m, verts=bm.verts)
        self._add_prop_bm(bm, mat, weight, subsurf=0, smooth=True)

    def prop_box(self, loc: Vector, size: tuple[float, float, float], mat: bpy.types.Material, weight, rot: tuple[float, float, float] = (0.0, 0.0, 0.0), bevel: float = 0.008, bevel_segs: int = 2, subsurf: int = 1, taper_top: tuple[float, float] | None = None):
        bm = bmesh.new()
        bmesh.ops.create_cube(bm, size=1.0)
        for v in bm.verts:
            v.co.x *= size[0]
            v.co.y *= size[1]
            v.co.z *= size[2]
            if taper_top and v.co.z > 0:
                v.co.x *= taper_top[0]
                v.co.y *= taper_top[1]
        if bevel > 0.0:
            bmesh.ops.bevel(bm, geom=list(bm.edges), offset=bevel, segments=bevel_segs, affect="EDGES", clamp_overlap=True)
        m = Matrix.Translation(loc) @ Euler(rot, "XYZ").to_matrix().to_4x4()
        bmesh.ops.transform(bm, matrix=m, verts=bm.verts)
        self._add_prop_bm(bm, mat, weight, subsurf=subsurf, smooth=True)

    def prop_cone(self, loc: Vector, r1: float, r2: float, depth: float, mat: bpy.types.Material, weight, segs: int = 20, rot: tuple[float, float, float] = (0.0, 0.0, 0.0), scale: tuple[float, float, float] = (1.0, 1.0, 1.0), subsurf: int = 1, edge_split_deg: float | None = None):
        bm = bmesh.new()
        bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segs, radius1=r1, radius2=r2, depth=depth)
        m = Matrix.Translation(loc) @ Euler(rot, "XYZ").to_matrix().to_4x4() @ Matrix.Diagonal((scale[0], scale[1], scale[2], 1.0))
        bmesh.ops.transform(bm, matrix=m, verts=bm.verts)
        self._add_prop_bm(bm, mat, weight, subsurf=subsurf, smooth=True, edge_split_deg=edge_split_deg)

    def prop_torus(self, loc: Vector, major_r: float, minor_r: float, mat: bpy.types.Material, weight, maj_s: int = 24, min_s: int = 12, rot: tuple[float, float, float] = (0.0, 0.0, 0.0), scale: tuple[float, float, float] = (1.0, 1.0, 1.0)):
        bm = bmesh.new()
        rings = []
        for i in range(maj_s):
            th = (2.0 * math.pi * i) / maj_s
            ct, st = math.cos(th), math.sin(th)
            ring = []
            for j in range(min_s):
                ph = (2.0 * math.pi * j) / min_s
                r = major_r + minor_r * math.cos(ph)
                ring.append(bm.verts.new((r * ct, r * st, minor_r * math.sin(ph))))
            rings.append(ring)
        for i in range(maj_s):
            r0, r1 = rings[i], rings[(i + 1) % maj_s]
            for j in range(min_s):
                j2 = (j + 1) % min_s
                bm.faces.new((r0[j], r1[j], r1[j2], r0[j2]))
        m = Matrix.Translation(loc) @ Euler(rot, "XYZ").to_matrix().to_4x4() @ Matrix.Diagonal((scale[0], scale[1], scale[2], 1.0))
        bmesh.ops.transform(bm, matrix=m, verts=bm.verts)
        self._add_prop_bm(bm, mat, weight, subsurf=0, smooth=True)

    def prop_tube(self, points: list[Vector], radii: list[float], mat: bpy.types.Material, weight, segs: int = 12, subsurf: int = 1):
        bm = bmesh.new()
        rings = []
        n = len(points)
        tang0 = (points[1] - points[0]).normalized()
        ref = Vector((1, 0, 0)) if abs(tang0.x) < 0.85 else Vector((0, 0, 1))
        u = tang0.cross(ref).normalized()
        v = tang0.cross(u).normalized()
        for i in range(n):
            if i == 0:
                tang = (points[1] - points[0]).normalized()
            elif i == n - 1:
                tang = (points[-1] - points[-2]).normalized()
            else:
                tang = (points[i + 1] - points[i - 1]).normalized()
            u = u - tang * u.dot(tang)
            if u.length < 1e-5:
                ref = Vector((1, 0, 0)) if abs(tang.x) < 0.85 else Vector((0, 0, 1))
                u = tang.cross(ref)
            u.normalize()
            v = tang.cross(u).normalized()
            rad = radii[i]
            ring = []
            for k in range(segs):
                a = (2.0 * math.pi * k) / segs
                ring.append(bm.verts.new(points[i] + (u * math.cos(a) + v * math.sin(a)) * rad))
            rings.append(ring)
        for i in range(n - 1):
            r0, r1 = rings[i], rings[i + 1]
            for k in range(segs):
                k2 = (k + 1) % segs
                bm.faces.new((r0[k], r0[k2], r1[k2], r1[k]))
        bm.faces.new(list(reversed(rings[0])))
        bm.faces.new(rings[-1])
        self._add_prop_bm(bm, mat, weight, subsurf=subsurf, smooth=True)

    def compute_organic_weights(self, p: Vector) -> dict[str, float]:
        a = self.anc
        z_hips = a["Hips"].z
        z_torso = a["Torso"].z
        z_chest = a["Chest"].z
        z_neck = a["Neck"].z

        if p.z <= z_hips:
            spine_w = {"Hips": 1.0}
        elif p.z <= z_torso:
            t = smoothstep(z_hips, z_torso, p.z)
            spine_w = {"Hips": 1.0 - t, "Torso": t}
        elif p.z <= z_chest:
            t = smoothstep(z_torso, z_chest, p.z)
            spine_w = {"Torso": 1.0 - t, "Chest": t}
        elif p.z <= z_neck:
            t = smoothstep(z_chest, z_neck, p.z)
            spine_w = {"Chest": 1.0 - t, "Head": t}
        else:
            spine_w = {"Head": 1.0}

        ax = abs(p.x)
        arm_start = max(0.175, self.shoulder_rx - 0.028)
        if ax > arm_start and 1.18 < p.z < 1.54:
            side = "L" if p.x > 0.0 else "R"
            el_x = abs(a[f"LowerArm.{side}"].x)
            ha_x = abs(a[f"Hand.{side}"].x)
            t_hand = clamp01((ax - 0.146) / (0.544 - 0.146))
            arm_cy = -0.057 * (1.0 - t_hand) + (-0.082) * t_hand
            r_arm_axis = math.hypot(p.y - arm_cy, p.z - 1.374)
            r_rad = max(self.arm_r + 0.025, 0.088)
            socket_radial = 1.0 - smoothstep(r_rad, r_rad + 0.045, r_arm_axis)
            clear_of_torso = smoothstep(self.shoulder_rx + 0.015, self.shoulder_rx + 0.055, ax)
            radial_mask = max(socket_radial, clear_of_torso)
            x_mask = smoothstep(arm_start, arm_start + 0.055, ax)
            arm_mask = x_mask * radial_mask
            if arm_mask > 0.01:
                if ax <= el_x:
                    t = smoothstep(el_x - 0.055, el_x + 0.055, ax)
                    arm_w = {f"UpperArm.{side}": 1.0 - t, f"LowerArm.{side}": t}
                elif ax <= ha_x:
                    t = smoothstep(ha_x - 0.055, ha_x + 0.045, ax)
                    arm_w = {f"LowerArm.{side}": 1.0 - t, f"Hand.{side}": t}
                else:
                    arm_w = {f"Hand.{side}": 1.0}
                out = {}
                for k, v in spine_w.items():
                    out[k] = out.get(k, 0.0) + v * (1.0 - arm_mask)
                for k, v in arm_w.items():
                    out[k] = out.get(k, 0.0) + v * arm_mask
                return out

        if p.z < 0.90 and p.y < 0.22:
            side = "L" if p.x >= 0.0 else "R"
            z_kn = a[f"LowerLeg.{side}"].z
            z_ft = 0.115
            leg_mask = 1.0 - smoothstep(0.74, 0.88, p.z)
            if leg_mask > 0.01:
                if p.z >= z_kn:
                    t = smoothstep(z_kn - 0.07, z_kn + 0.07, p.z)
                    leg_w = {f"LowerLeg.{side}": 1.0 - t, f"UpperLeg.{side}": t}
                elif p.z >= z_ft:
                    t = smoothstep(z_ft - 0.04, z_ft + 0.06, p.z)
                    leg_w = {f"Foot.{side}": 1.0 - t, f"LowerLeg.{side}": t}
                else:
                    leg_w = {f"Foot.{side}": 1.0}
                out = {}
                for k, v in spine_w.items():
                    out[k] = out.get(k, 0.0) + v * (1.0 - leg_mask)
                for k, v in leg_w.items():
                    out[k] = out.get(k, 0.0) + v * leg_mask
                return out

        return spine_w

    def finish(self, base_name: str, paint_fn, voxel_size: float = 0.015, smooth_iters: int = 10, decimate_ratio: float = 0.45, roughness: float = 0.80, coat: float = 0.04):
        inv_arm = self.arm.matrix_world.inverted()

        raw_mesh = bpy.data.meshes.new(f"{base_name}_RawBody")
        self.body_bm.to_mesh(raw_mesh)
        self.body_bm.free()

        body_obj = bpy.data.objects.new(f"{base_name}_Body", raw_mesh)
        bpy.context.scene.collection.objects.link(body_obj)

        rem = body_obj.modifiers.new("VoxelRemesh", "REMESH")
        rem.mode = "VOXEL"
        rem.voxel_size = voxel_size
        rem.adaptivity = 0.0020
        rem.use_smooth_shade = True

        sm = body_obj.modifiers.new("OrganicSmooth", "SMOOTH")
        sm.factor = 0.60
        sm.iterations = smooth_iters

        if decimate_ratio < 0.99:
            dec = body_obj.modifiers.new("CleanDecimate", "DECIMATE")
            dec.decimate_type = "COLLAPSE"
            dec.ratio = decimate_ratio

        mesh = apply_modifiers_to_mesh(body_obj)
        set_smooth_all(mesh, True)

        bm_f = bmesh.new()
        bm_f.from_mesh(mesh)
        bmesh.ops.triangulate(bm_f, faces=bm_f.faces)
        bmesh.ops.recalc_face_normals(bm_f, faces=bm_f.faces)
        bm_f.to_mesh(mesh)
        bm_f.free()
        set_smooth_all(mesh, True)

        world_cos = [v.co.copy() for v in mesh.vertices]
        world_nrms = [v.normal.copy() for v in mesh.vertices]

        vcol_layer = mesh.color_attributes.new(name="Col", type="BYTE_COLOR", domain="CORNER")
        vert_rgbs: list[tuple[float, float, float]] = []
        for p, n in zip(world_cos, world_nrms):
            r, g, b_c = paint_fn(p, n)
            ao = 1.0
            if p.z < 0.84 and abs(p.x) < 0.080:
                ao *= 0.82 + 0.18 * smoothstep(0.0, 0.080, abs(p.x))
            if 1.23 < p.z < 1.37 and 0.14 < abs(p.x) < 0.26 and n.z < -0.12:
                ao *= 0.85
            if 1.38 < p.z < 1.50 and n.z < -0.22:
                ao *= 0.88
            ao *= 0.94 + 0.08 * clamp01(n.z * 0.5 + 0.5)
            vert_rgbs.append((clamp01(r * ao), clamp01(g * ao), clamp01(b_c * ao)))

        for poly in mesh.polygons:
            for li in poly.loop_indices:
                vi = mesh.loops[li].vertex_index
                cr, cg, cb = vert_rgbs[vi]
                vcol_layer.data[li].color = (cr, cg, cb, 1.0)

        mat_body = make_vcol_mat(f"{base_name}_SkinMat", roughness=roughness, coat=coat)
        mesh.materials.clear()
        mesh.materials.append(mat_body)

        mesh.transform(inv_arm)
        mesh.update()

        body_obj.parent = self.arm
        vg_cache: dict[str, bpy.types.VertexGroup] = {}
        for vi, p in enumerate(world_cos):
            wdict = self.compute_organic_weights(p)
            items = sorted(
                ((k, v) for k, v in wdict.items() if k in self.arm.data.bones and v > 0.004),
                key=lambda kv: kv[1],
                reverse=True,
            )[:4]
            total = sum(v for _, v in items) or 1.0
            for bname, wval in items:
                if bname not in vg_cache:
                    vg_cache[bname] = body_obj.vertex_groups.new(name=bname)
                vg_cache[bname].add([vi], wval / total, "REPLACE")

        arm_mod = body_obj.modifiers.new("Armature", "ARMATURE")
        arm_mod.object = self.arm

        if self.prop_parts or self.morph_parts:
            bm_p = bmesh.new()
            p_mats: list[bpy.types.Material] = []
            p_mat_idx: dict[str, int] = {}
            p_weights: list[dict[str, float]] = []
            p_grip_l: list[Vector] = []
            p_grip_r: list[Vector] = []

            for pobj, wspec in self.prop_parts:
                m = pobj.data.materials[0]
                if m.name not in p_mat_idx:
                    p_mat_idx[m.name] = len(p_mats)
                    p_mats.append(m)
                mi = p_mat_idx[m.name]

                tmp = bmesh.new()
                tmp.from_mesh(pobj.data)
                vmap = {}
                for v in tmp.verts:
                    nv = bm_p.verts.new(v.co)
                    vmap[v.index] = nv
                    w = wspec(v.co) if callable(wspec) else {wspec: 1.0}
                    p_weights.append(w)
                    p_grip_l.append(v.co.copy())
                    p_grip_r.append(v.co.copy())
                bm_p.verts.ensure_lookup_table()
                for f in tmp.faces:
                    try:
                        nf = bm_p.faces.new([vmap[v.index] for v in f.verts])
                        nf.material_index = mi
                        nf.smooth = f.smooth
                    except ValueError:
                        pass
                tmp.free()

                old_m = pobj.data
                bpy.data.objects.remove(pobj, do_unlink=True)
                if old_m.users == 0:
                    bpy.data.meshes.remove(old_m)

            for v_open, v_gl, v_gr, faces_m, mat_m, wspec in self.morph_parts:
                if mat_m.name not in p_mat_idx:
                    p_mat_idx[mat_m.name] = len(p_mats)
                    p_mats.append(mat_m)
                mi = p_mat_idx[mat_m.name]
                bm_verts = []
                for co_b, co_l, co_r in zip(v_open, v_gl, v_gr):
                    nv = bm_p.verts.new(co_b)
                    bm_verts.append(nv)
                    w = wspec(co_b) if callable(wspec) else {wspec: 1.0}
                    p_weights.append(w)
                    p_grip_l.append(co_l.copy())
                    p_grip_r.append(co_r.copy())
                bm_p.verts.ensure_lookup_table()
                for f_idx in faces_m:
                    try:
                        nf = bm_p.faces.new([bm_verts[i] for i in f_idx])
                        nf.material_index = mi
                        nf.smooth = True
                    except ValueError:
                        pass

            bmesh.ops.recalc_face_normals(bm_p, faces=bm_p.faces)
            bmesh.ops.transform(bm_p, matrix=inv_arm, verts=bm_p.verts)
            bmesh.ops.triangulate(bm_p, faces=bm_p.faces)
            prop_mesh = bpy.data.meshes.new(f"{base_name}_Props")
            bm_p.to_mesh(prop_mesh)
            bm_p.free()
            for m in p_mats:
                prop_mesh.materials.append(m)
            prop_mesh.validate(verbose=False)

            prop_obj = bpy.data.objects.new(f"{base_name}_Props", prop_mesh)
            bpy.context.scene.collection.objects.link(prop_obj)
            prop_obj.parent = self.arm

            if self.morph_parts:
                prop_obj.shape_key_add(name="Basis", from_mix=False)
                sk_l = prop_obj.shape_key_add(name="Grip.L", from_mix=False)
                sk_r = prop_obj.shape_key_add(name="Grip.R", from_mix=False)
                sk_l.value = 0.0
                sk_r.value = 0.0
                prop_obj.active_shape_key_index = 0
                for vi in range(len(prop_mesh.vertices)):
                    sk_l.data[vi].co = inv_arm @ p_grip_l[vi]
                    sk_r.data[vi].co = inv_arm @ p_grip_r[vi]

            pvg: dict[str, bpy.types.VertexGroup] = {}
            for vi, wdict in enumerate(p_weights):
                total = sum(wdict.values()) or 1.0
                for bname, wval in wdict.items():
                    if bname not in self.arm.data.bones:
                        continue
                    if bname not in pvg:
                        pvg[bname] = prop_obj.vertex_groups.new(name=bname)
                    pvg[bname].add([vi], wval / total, "REPLACE")

            pmod = prop_obj.modifiers.new("Armature", "ARMATURE")
            pmod.object = self.arm


def build_sculpted_head_common(
    arm: bpy.types.Object,
    h: Vector,
    name: str,
    rx_base: float,
    ry_base: float,
    rz_base: float,
    eval_head_point,
    paint_head_fn,
    neck_rx: float,
    neck_ry: float,
    ear_x: float,
    ear_z: float,
    ear_scale: tuple[float, float, float] = (0.017, 0.036, 0.054),
    cuts: int = 16,
) -> bpy.types.Object:
    """Pole-free subdivided cube-sphere sculpted head + neck + sculpted C-helix ears."""
    inv_arm = arm.matrix_world.inverted()
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=2.0)
    bmesh.ops.subdivide_edges(bm, edges=list(bm.edges), cuts=cuts, use_grid_fill=True)

    for v in bm.verts:
        u = v.co.normalized()
        theta = math.acos(max(-1.0, min(1.0, -u.y)))
        if 1e-5 < theta < math.pi - 1e-5:
            theta_new = theta - 0.22 * math.sin(theta)
            scale_xz = math.sin(theta_new) / math.sin(theta)
            u = Vector((u.x * scale_xz, -math.cos(theta_new), u.z * scale_xz)).normalized()
        v.co = eval_head_point(u)

    # Smooth neck cylinder
    neck_rings = [
        (1.365, neck_rx * 1.08, neck_ry * 1.06, -0.028),
        (1.418, neck_rx,        neck_ry,        -0.030),
        (1.468, neck_rx * 0.98, neck_ry * 0.98, -0.032),
        (1.520, neck_rx * 1.04, neck_ry * 1.02, -0.034),
    ]
    n_seg = 24
    n_rows = []
    for zn, rxn, ryn, yn in neck_rings:
        row = []
        for k in range(n_seg):
            a = (2.0 * math.pi * k) / n_seg
            row.append(bm.verts.new((math.cos(a) * rxn, yn + math.sin(a) * ryn, zn)))
        n_rows.append(row)
    for r in range(len(n_rows) - 1):
        for k in range(n_seg):
            k2 = (k + 1) % n_seg
            bm.faces.new((n_rows[r][k], n_rows[r][k2], n_rows[r + 1][k2], n_rows[r + 1][k]))

    # Sculpted ears
    ear_vert_indices: set[int] = set()
    for sgn in (-1.0, 1.0):
        bm_e = bmesh.new()
        bmesh.ops.create_uvsphere(bm_e, u_segments=18, v_segments=12, radius=1.0)
        for ev in bm_e.verts:
            ex, ey, ez = ev.co.x, ev.co.y, ev.co.z
            w_z = 1.0 + 0.18 * smoothstep(-0.4, 0.6, ez) - 0.12 * smoothstep(0.65, 1.0, ez)
            px = ex * ear_scale[0]
            py = ey * ear_scale[1] * w_z
            pz = ez * ear_scale[2]
            r_ear = math.hypot((ey + 0.10) / 0.62, (ez + 0.04) / 0.66)
            if sgn * ex > 0.05:
                bowl = (1.0 - smoothstep(0.35, 0.80, r_ear)) * smoothstep(0.05, 0.55, sgn * ex)
                rim = math.exp(-((r_ear - 0.90) / 0.20) ** 2) * smoothstep(0.0, 0.5, sgn * ex) * smoothstep(-0.6, 0.4, ey)
                px += sgn * (0.005 * rim - 0.010 * bowl)
            py += 0.008 * max(0.0, sgn * ex)
            ev.co = Vector((px, py, pz))
        ear_m = (
            Matrix.Translation(h + Vector((sgn * ear_x, 0.012, ear_z)))
            @ Euler((0.05, -sgn * 0.05, sgn * 0.32), "XYZ").to_matrix().to_4x4()
        )
        bmesh.ops.transform(bm_e, matrix=ear_m, verts=bm_e.verts)
        bmesh.ops.recalc_face_normals(bm_e, faces=bm_e.faces)
        ev_map = {}
        for ev in bm_e.verts:
            nv = bm.verts.new(ev.co)
            ev_map[ev.index] = nv
        bm.verts.ensure_lookup_table()
        for nv in ev_map.values():
            ear_vert_indices.add(nv.index)
        for ef in bm_e.faces:
            try:
                bm.faces.new([ev_map[ev.index] for ev in ef.verts])
            except ValueError:
                pass
        bm_e.free()

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bmesh.ops.triangulate(bm, faces=bm.faces)
    bm.verts.index_update()
    ear_flag_mask = [v.index in ear_vert_indices for v in bm.verts]

    head_mesh = bpy.data.meshes.new(f"{name}_Mesh")
    bm.to_mesh(head_mesh)
    bm.free()
    set_smooth_all(head_mesh, True)

    world_cos = [v.co.copy() for v in head_mesh.vertices]
    world_nrms = [v.normal.copy() for v in head_mesh.vertices]

    vcol_layer = head_mesh.color_attributes.new(name="Col", type="BYTE_COLOR", domain="CORNER")
    vert_rgbs = []
    for vi, (p, n) in enumerate(zip(world_cos, world_nrms)):
        r, g, b_c = paint_head_fn(vi, p, n, ear_flag_mask[vi])
        ao = 0.94 + 0.08 * clamp01(n.z * 0.5 + 0.5)
        if p.z < h.z - 0.145 and n.z < -0.22:
            ao *= 0.86
        vert_rgbs.append((clamp01(r * ao), clamp01(g * ao), clamp01(b_c * ao)))

    for poly in head_mesh.polygons:
        for li in poly.loop_indices:
            vi = head_mesh.loops[li].vertex_index
            cr, cg, cb = vert_rgbs[vi]
            vcol_layer.data[li].color = (cr, cg, cb, 1.0)

    mat_head = make_vcol_mat(f"{name}_SkinMat", roughness=0.72, coat=0.05)
    head_mesh.materials.clear()
    head_mesh.materials.append(mat_head)

    head_mesh.transform(inv_arm)
    head_mesh.update()

    head_obj = bpy.data.objects.new(name, head_mesh)
    bpy.context.scene.collection.objects.link(head_obj)
    head_obj.parent = arm

    vg_head = head_obj.vertex_groups.new(name="Head")
    vg_chest = head_obj.vertex_groups.new(name="Chest")
    for vi, p in enumerate(world_cos):
        if p.z >= 1.465:
            vg_head.add([vi], 1.0, "REPLACE")
        elif p.z <= 1.390:
            vg_chest.add([vi], 1.0, "REPLACE")
        else:
            t_h = smoothstep(1.390, 1.465, p.z)
            vg_head.add([vi], t_h, "REPLACE")
            vg_chest.add([vi], 1.0 - t_h, "REPLACE")

    hmod = head_obj.modifiers.new("Armature", "ARMATURE")
    hmod.object = arm
    return head_obj


def make_torso_sampler(torso_prof: list[tuple[float, float, float, float]]):
    def sample_torso(z: float) -> tuple[float, float, float]:
        if z <= torso_prof[0][0]:
            _, rx, ry, yo = torso_prof[0]
            return rx, ry, yo
        if z >= torso_prof[-1][0]:
            _, rx, ry, yo = torso_prof[-1]
            return rx, ry, yo
        for i in range(len(torso_prof) - 1):
            z0, rx0, ry0, y0 = torso_prof[i]
            z1, rx1, ry1, y1 = torso_prof[i + 1]
            if z0 <= z <= z1:
                t = (z - z0) / max(1e-5, z1 - z0)
                return rx0 + (rx1 - rx0) * t, ry0 + (ry1 - ry0) * t, y0 + (y1 - y0) * t
        _, rx, ry, yo = torso_prof[-1]
        return rx, ry, yo

    def torso_front_y(x: float, z: float, shrink: float = 0.985) -> float:
        rx, ry, yo = sample_torso(z)
        rx *= shrink
        ry *= shrink
        nx = max(-0.97, min(0.97, x / max(1e-4, rx)))
        return yo - ry * math.sqrt(max(0.0, 1.0 - nx * nx))

    return sample_torso, torso_front_y


# =============================================================================
# AVATAR 10: 范德彪 (FAN DEBIAO — Victoria Entertainment General Manager!)
# =============================================================================
def build_avatar_10_fandebiao() -> dict:
    arm, anc = load_clean_armature()
    b = OrganicAvatarBuilder(arm, anc)

    # 1) Portly, proud boss physique: generous rounded belly, broad padded suit shoulders!
    torso_prof = [
        (0.73, 0.228, 0.186, -0.044),  # hip / tailored trouser seat
        (0.84, 0.252, 0.212, -0.056),  # portly beltline
        (0.97, 0.270, 0.232, -0.068),  # iconic proud "彪哥将军肚" belly curve!
        (1.11, 0.268, 0.226, -0.060),  # broad full chest
        (1.25, 0.264, 0.212, -0.048),  # upper chest
        (1.36, 0.254, 0.192, -0.038),  # crisp padded suit shoulders
        (1.43, 0.188, 0.156, -0.030),  # collar slope
        (1.47, 0.138, 0.128, -0.026),  # neck root
    ]
    b.body_loft(torso_prof, segs=32)
    sample_torso, torso_front_y = make_torso_sampler(torso_prof)

    # Tailored suit sleeves + fair-warm boss hands
    b.add_seamless_arms(r_sh=0.098, r_el=0.084, r_wr=0.052, hand_hex=0xE4AD89, hand_scale=0.98)
    # Straight tailored dark dress trousers
    b.add_trouser_legs(r_hip=0.090, r_kn=0.080, r_ank=0.064, fullness=1.06)

    # 2) Dedicated Sculpted Portly Jovial Boss Head (round cheeks, strong nose, sly confident smirk!)
    h = anc["Head"] + Vector((0.0, -0.004, 0.144))
    rx_b, ry_b, rz_b = 0.196, 0.200, 0.214

    def eval_fdb_head(u_in: Vector) -> Vector:
        ux, uy, uz = u_in.x, u_in.y, u_in.z
        x = ux * rx_b
        y = uy * ry_b
        z = uz * rz_b

        # Round, prosperous, slightly fuller lower cheeks & soft boss jowls ("福态圆润脸")
        jowl = (
            math.exp(-((abs(ux) - 0.64) / 0.32) ** 2)
            * math.exp(-((uz + 0.34) / 0.30) ** 2)
            * smoothstep(0.42, -0.28, uy)
        )
        x += math.copysign(0.016 * jowl, ux) if abs(ux) > 1e-4 else 0.0
        y -= 0.012 * jowl

        # Full rounded cheekbones
        cheek = (
            (gauss(ux - 0.38, uz + 0.16, 0.24, 0.20) + gauss(ux + 0.38, uz + 0.16, 0.24, 0.20))
            * smoothstep(0.15, -0.45, uy)
        )
        y -= 0.015 * cheek

        # Soft double-chin warmth under jaw
        under_chin = smoothstep(0.0, -0.70, uy) * math.exp(-((uz + 0.78) / 0.22) ** 2) * math.exp(-(ux / 0.55) ** 2)
        z -= 0.010 * under_chin
        y -= 0.010 * under_chin

        # Rounded occiput & clean nape
        nape_in = smoothstep(0.20, 0.78, uy) * smoothstep(-0.38, -0.82, uz)
        y -= 0.020 * nape_in

        fm = smoothstep(-0.18, -0.56, uy)
        if fm > 0.001:
            fx, fz = ux, uz
            # Proud confident brow ridge
            brow = math.exp(-((fz - 0.17) / 0.065) ** 2) * smoothstep(0.04, 0.16, abs(fx)) * (1.0 - smoothstep(0.42, 0.58, abs(fx)))
            y -= 0.010 * brow * fm

            # Sculpted strong straight nose bridge + dignified rounded nose tip & wings
            bridge = gauss(fx, fz + 0.02, 0.068, 0.130)
            tip = gauss(fx, fz + 0.18, 0.096, 0.072)
            wings = gauss(abs(fx) - 0.098, fz + 0.21, 0.048, 0.038)
            y -= (0.016 * bridge + 0.028 * tip + 0.013 * wings) * fm

            # Confident wry boss smile (slightly asymmetrical smirk — right corner lifted higher!)
            fx_c = max(-0.28, min(0.28, fx))
            z_m = -0.370 + 0.85 * (fx_c * fx_c) - 0.075 * fx_c  # subtle roguish asymmetrical lift!
            m_w = math.exp(-((fx / 0.235) ** 4))
            up_lip = math.exp(-((fz - (z_m + 0.026)) / 0.030) ** 2) * m_w
            lo_lip = math.exp(-((fz - (z_m - 0.032)) / 0.034) ** 2) * math.exp(-((fx / 0.195) ** 4))
            m_seam = math.exp(-((fz - z_m) / 0.013) ** 2) * m_w
            y -= (0.014 * up_lip + 0.016 * lo_lip) * fm
            y += 0.008 * m_seam * fm

            # Firm rounded chin
            chin = gauss(fx, fz + 0.58, 0.20, 0.11)
            y -= 0.016 * chin * fm

        return h + Vector((x, y, z))

    c_skin = hex_rgb_lin(0xE4AD89)
    c_skin_hi = hex_rgb_lin(0xF3C5A5)
    c_skin_sh = hex_rgb_lin(0xB57456)
    c_cheek = hex_rgb_lin(0xD97D66)
    c_lip = hex_rgb_lin(0xC2685A)
    c_mouth = hex_rgb_lin(0x5A2A20)
    c_stubble = hex_rgb_lin(0xB08670)

    def paint_fdb_head(vi: int, p: Vector, n: Vector, is_ear: bool):
        d = p - h
        u = Vector((d.x / rx_b, d.y / ry_b, d.z / rz_b))
        ul = u.length or 1.0
        ux, uy, uz = u.x / ul, u.y / ul, u.z / ul
        if p.z < h.z - 0.175 and not is_ear:
            return mix_rgb(c_skin_sh, c_skin, 0.45 + 0.40 * smoothstep(h.z - 0.24, h.z - 0.17, p.z))
        col = mix_rgb(c_skin, c_skin_hi, smoothstep(-0.1, 0.72, n.z) * 0.28)
        if is_ear:
            t_bowl = smoothstep(0.018, -0.016, d.y - 0.012) * (1.0 - smoothstep(0.018, 0.040, abs(d.z + 0.020)))
            return mix_rgb(col, c_skin_sh, t_bowl * 0.52)
        fm = smoothstep(-0.18, -0.56, uy)
        if fm > 0.001:
            fx, fz = ux, uz
            # Warm rosy prosperous cheeks
            t_chk = (gauss(fx - 0.39, fz + 0.19, 0.22, 0.18) + gauss(fx + 0.39, fz + 0.19, 0.22, 0.18)) * fm
            col = mix_rgb(col, c_cheek, clamp01(t_chk * 0.36))
            # Subtle mature laugh-line (nasolabial) & light chin shadow
            t_nl = (gauss(abs(fx) - 0.25, fz + 0.28, 0.045, 0.13) * 0.35 + gauss(fx, fz + 0.245, 0.09, 0.025) * 0.42) * fm
            col = mix_rgb(col, c_skin_sh, clamp01(t_nl))
            # Very subtle mature lower-jaw warmth
            t_jaw = smoothstep(-0.28, -0.62, fz) * (1.0 - smoothstep(0.45, 0.75, abs(fx))) * fm
            col = mix_rgb(col, c_stubble, t_jaw * 0.14)
            # Confident smirk lips
            fx_c = max(-0.28, min(0.28, fx))
            z_m = -0.370 + 0.85 * (fx_c * fx_c) - 0.075 * fx_c
            m_w = math.exp(-((fx / 0.235) ** 4))
            t_lip = (math.exp(-((fz - (z_m + 0.024)) / 0.030) ** 2) + math.exp(-((fz - (z_m - 0.030)) / 0.034) ** 2)) * m_w * fm
            col = mix_rgb(col, c_lip, clamp01(t_lip * 0.55))
            t_seam = math.exp(-((fz - z_m) / 0.015) ** 2) * m_w * fm
            col = mix_rgb(col, c_mouth, clamp01(t_seam * 0.86))
        return col

    build_sculpted_head_common(
        arm, h, "Avatar10_FanDebiao_Head", rx_b, ry_b, rz_b,
        eval_fdb_head, paint_fdb_head,
        neck_rx=0.126, neck_ry=0.120, ear_x=0.194, ear_z=-0.020,
        ear_scale=(0.018, 0.037, 0.056), cuts=16,
    )

    # 3) Body vertex colors (Rich Burgundy Suit + Retro Cream-Gold Patterned Shirt + Charcoal Dress Pants!)
    c_suit_hi = hex_rgb_lin(0x7B1B2E)    # Victoria boss rich burgundy wine-red suit!
    c_suit_lo = hex_rgb_lin(0x581120)    # Deep wine-burgundy shadow/damask tone
    c_shirt_bg = hex_rgb_lin(0xEBD4AA)   # Retro champagne-gold open dress shirt
    c_shirt_pat = hex_rgb_lin(0xB84A39)  # Subtle retro crimson-gold jacquard shirt motifs
    c_pants = hex_rgb_lin(0x222633)      # Crisp charcoal-navy tailored trousers
    c_pants_lo = hex_rgb_lin(0x191C27)
    c_cuff_w = hex_rgb_lin(0xF6F2EA)     # French white shirt cuff peek
    c_skin_w = hex_rgb_lin(0xE4AD89)

    def paint_fdb_body(p: Vector, _n: Vector):
        # Trousers cleanly tucked under 3D suit hem & belt (zero bleed onto thighs!)
        if p.z < 0.848:
            crease = 0.5 + 0.5 * math.sin(p.z * 20.0)
            return mix_rgb(c_pants_lo, c_pants, 0.55 + 0.35 * crease)
        # Sleeve wrist -> white French cuff -> hand
        if abs(p.x) > 0.490 and p.z > 1.22:
            if abs(p.x) > 0.520:
                return mix_rgb(c_cuff_w, c_skin_w, smoothstep(0.520, 0.538, abs(p.x)))
            return mix_rgb(c_suit_hi, c_cuff_w, smoothstep(0.490, 0.504, abs(p.x)))
        # Open front shirt window (p.y < -0.10, center chest)
        shirt_half_w = 0.095 + 0.024 * smoothstep(0.86, 1.38, p.z)
        if p.y < -0.10 and abs(p.x) < shirt_half_w and p.z > 0.815:
            pat = 0.5 + 0.5 * math.sin(p.x * 115.0) * math.cos(p.z * 85.0)
            t_in = 1.0 - smoothstep(shirt_half_w - 0.012, shirt_half_w, abs(p.x))
            shirt_c = mix_rgb(c_shirt_bg, c_shirt_pat, smoothstep(0.58, 0.90, pat) * 0.45)
            return mix_rgb(c_suit_lo, shirt_c, t_in)
        # Burgundy jacquard dark-pattern suit fabric
        damask = 0.5 + 0.5 * math.sin(p.x * 68.0 + p.z * 54.0) * math.cos(p.y * 62.0 - p.z * 48.0)
        return mix_rgb(c_suit_lo, c_suit_hi, 0.48 + 0.42 * damask)

    # 4) Materials (Careful material naming for HqAssets.ts convertPreservedMat!)
    #    - 'gold' -> gleaming PBR metal in Three.js!
    #    - 'shades' -> glossy reflective glass in Three.js!
    #    - 'pomade' / 'polish' -> sleek glossy finish!
    #    - NO 'blk'/'dark' on matte fabric!
    m_hair = make_mat("fdb_hair_pomade", 0x15151A, metallic=0.05, roughness=0.26, coat=0.68)
    m_brow = make_mat("fdb_brow_hair", 0x1D1B1E, roughness=0.72)
    m_mouth_ln = make_mat("fdb_mouth_line", 0x7E382C, roughness=0.52)
    m_shades_lens = make_mat("fdb_shades_lens", 0x0B0E16, metallic=0.18, roughness=0.06, coat=1.0)
    m_gold_frame = make_mat("fdb_gold_frame", 0xF5C242, metallic=0.94, roughness=0.16, coat=0.45)
    m_gold_chain = make_mat("fdb_gold_chain", 0xFFD04A, metallic=0.96, roughness=0.15, coat=0.55)
    m_gold_watch = make_mat("fdb_gold_watch", 0xF5C544, metallic=0.95, roughness=0.16, coat=0.50)
    m_watch_dial = make_mat("fdb_watch_dial", 0xFAF6EB, roughness=0.18, coat=0.60)
    m_suit = make_mat("fdb_suit_burgundy", 0x6D1729, roughness=0.84, coat=0.0)
    m_lapel = make_mat("fdb_suit_lapel", 0x4E0F1D, roughness=0.74, coat=0.04)
    m_shirt = make_mat("fdb_shirt_cream", 0xEED7AF, roughness=0.80, coat=0.0)
    m_shirt_accent = make_mat("fdb_shirt_trim", 0xB84A39, roughness=0.78, coat=0.0)
    m_cuff = make_mat("fdb_cuff_white", 0xF8F5EE, roughness=0.74)
    m_pocket = make_mat("fdb_pocket_white", 0xFFFFFF, roughness=0.72)
    m_belt = make_mat("fdb_belt_leather", 0x241B19, roughness=0.42, coat=0.22)
    m_shoe = make_mat("fdb_shoe_polish", 0x14161D, metallic=0.08, roughness=0.20, coat=0.82)
    m_sole = make_mat("fdb_shoe_sole", 0x2C211D, roughness=0.68)

    def torso_w(co: Vector) -> dict[str, float]:
        return b.compute_organic_weights(co)

    # 5) ICONIC SLICKED-BACK 3/7 OIL POMPADOUR HAIR + SHARP SIDEBURNS ("乌黑油亮大背头与鬓角")!
    # (a) Continuous slicked-back crown & rear hair shell hugging the skull
    bm_hair = bmesh.new()
    n_hu = 26
    a0, a1 = math.radians(-22.0), math.radians(202.0)
    hair_rows = [
        (0.055, 0.055,  0.242, 0.024),  # crown top
        (0.148, 0.148,  0.222, 0.026),  # upper dome
        (0.206, 0.212,  0.155, 0.026),  # temple sweep
        (0.212, 0.218,  0.058, 0.022),  # mid sides & back
        (0.202, 0.212, -0.042, 0.018),  # lower back taper
        (0.174, 0.194, -0.122, 0.012),  # clean nape hairline
    ]
    ho_g, hi_g = [], []
    for ri, (rx, ry, zr, th) in enumerate(hair_rows):
        orow, irow = [], []
        for k in range(n_hu):
            u = k / (n_hu - 1)
            a = a0 + (a1 - a0) * u
            ca, sa = math.cos(a), math.sin(a)
            # Swept-back ridges (comb grooves!)
            comb = 1.0 + 0.014 * math.sin(u * math.pi * 10.0) * smoothstep(0.0, 0.6, ri / 5.0)
            y_shift = 0.012
            # Raise slightly above ears so sculpted ears stay cleanly visible!
            ear_clear = 0.0
            if ri >= 3 and abs(ca) > 0.78 and sa < 0.35:
                ear_clear = 0.042 * smoothstep(0.78, 0.96, abs(ca)) * (1.0 - smoothstep(-0.1, 0.35, sa))
            po = h + Vector((ca * rx * comb, sa * ry * comb + y_shift, zr + ear_clear))
            pi = h + Vector((ca * max(0.02, rx - th), sa * max(0.02, ry - th) + y_shift, zr + ear_clear - 0.004))
            orow.append(bm_hair.verts.new(po))
            irow.append(bm_hair.verts.new(pi))
        ho_g.append(orow)
        hi_g.append(irow)
    for r in range(len(hair_rows) - 1):
        for k in range(n_hu - 1):
            bm_hair.faces.new((ho_g[r][k], ho_g[r + 1][k], ho_g[r + 1][k + 1], ho_g[r][k + 1]))
            bm_hair.faces.new((hi_g[r][k], hi_g[r][k + 1], hi_g[r + 1][k + 1], hi_g[r + 1][k]))
    for k in range(n_hu - 1):
        bm_hair.faces.new((ho_g[-1][k], hi_g[-1][k], hi_g[-1][k + 1], ho_g[-1][k + 1]))
    for r in range(len(hair_rows) - 1):
        bm_hair.faces.new((ho_g[r][0], hi_g[r][0], hi_g[r + 1][0], ho_g[r + 1][0]))
        bm_hair.faces.new((ho_g[r][-1], ho_g[r + 1][-1], hi_g[r + 1][-1], hi_g[r][-1]))
    ct = bm_hair.verts.new(h + Vector((0.0, 0.012, 0.246)))
    cb = bm_hair.verts.new(h + Vector((0.0, 0.012, 0.220)))
    for k in range(n_hu - 1):
        bm_hair.faces.new((ct, ho_g[0][k], ho_g[0][k + 1]))
        bm_hair.faces.new((cb, hi_g[0][k + 1], hi_g[0][k]))
    b._add_prop_bm(bm_hair, m_hair, "Head", subsurf=1, smooth=True)

    # (b) Iconic high slicked-back 3/7 pompadour sweep wave (main voluminous sweep on -X..+0.06, sleek side on +X!)
    b.prop_sphere(h + Vector((-0.028, -0.056, 0.172)), (0.168, 0.148, 0.088), m_hair, "Head", rot=(0.24, 0.14, 0.10), segs=24, rings=14)
    # Sculpted slick swept hair strands sweeping back from the 3/7 part!
    for idx_s, (x_start, x_end, z_peak, rad) in enumerate([
        (-0.140, -0.155, 0.196, 0.036),
        (-0.082, -0.095, 0.236, 0.046),
        (-0.012, -0.018, 0.250, 0.048),
        ( 0.045,  0.048, 0.238, 0.036),
        ( 0.118,  0.148, 0.194, 0.034),
    ]):
        b.prop_tube(
            [
                h + Vector((x_start, -0.168 + abs(x_start) * 0.22, z_peak - 0.048)),
                h + Vector((x_start * 0.95, -0.075, z_peak + 0.012)),
                h + Vector((x_end, 0.065, z_peak - 0.010)),
                h + Vector((x_end * 0.92, 0.175, z_peak - 0.095)),
            ],
            [rad * 0.62, rad, rad * 0.95, rad * 0.55],
            m_hair, "Head", segs=12, subsurf=1,
        )
    # Sharp tailored sideburns ("鬓角") right in front of both ears!
    for sx in (-1.0, 1.0):
        b.prop_box(
            h + Vector((sx * 0.186, -0.036, 0.018)), (0.024, 0.036, 0.096),
            m_hair, "Head", rot=(0.08, 0.0, sx * 0.12), bevel=0.008, subsurf=1,
        )
        # Expressive confident eyebrows peeking cleanly right above the sunglasses top rim!
        b.prop_tube(
            [
                h + Vector((sx * 0.038, -0.198, 0.068)),
                h + Vector((sx * 0.088, -0.192, 0.080)),
                h + Vector((sx * 0.140, -0.166, 0.068)),
            ],
            [0.0075, 0.0088, 0.0052], m_brow, "Head", segs=8, subsurf=1,
        )

    # 6) ICONIC WIDE-FRAME JET-BLACK BOSS SUNGLASSES WITH GOLD RIM & DOUBLE BRIDGE + CONFIDENT SMIRK!
    # Crisp sculpted sly asymmetrical boss smile ("彪哥式自信微笑", proud on front lip surface!)
    b.prop_tube(
        [
            h + Vector((-0.056, -0.196, -0.072)),
            h + Vector((-0.020, -0.210, -0.083)),
            h + Vector(( 0.022, -0.210, -0.080)),
            h + Vector(( 0.058, -0.194, -0.062)),  # roguish lifted corner!
        ],
        [0.0044, 0.0064, 0.0064, 0.0048], m_mouth_ln, "Head", segs=8, subsurf=1,
    )

    sh_y = -0.214
    sh_z = 0.010
    for sx in (-1.0, 1.0):
        # Wide glossy curved-feel jet-black lens (sleek & proud!)
        b.prop_box(
            h + Vector((sx * 0.078, sh_y - 0.004, sh_z)), (0.118, 0.020, 0.074),
            m_shades_lens, "Head", rot=(0.05, 0.0, -sx * 0.12), bevel=0.008, subsurf=1,
        )
        # Crisp metallic gold rim frame hugging lens tightly
        b.prop_box(
            h + Vector((sx * 0.078, sh_y + 0.004, sh_z)), (0.130, 0.016, 0.085),
            m_gold_frame, "Head", rot=(0.05, 0.0, -sx * 0.12), bevel=0.008, subsurf=1,
        )
        # Sleek metallic gold temple arms sweeping back cleanly over both ears!
        b.prop_tube(
            [
                h + Vector((sx * 0.138, sh_y + 0.012, sh_z + 0.022)),
                h + Vector((sx * 0.196, -0.115, sh_z + 0.026)),
                h + Vector((sx * 0.200,  0.008, sh_z + 0.024)),
                h + Vector((sx * 0.194,  0.052, sh_z - 0.010)),
            ],
            [0.0075, 0.0072, 0.0068, 0.0055], m_gold_frame, "Head", segs=8, subsurf=0,
        )
    # Signature double-bar golden aviator nose bridge & top brow bar!
    b.prop_tube(
        [h + Vector((-0.026, sh_y - 0.005, sh_z + 0.032)), h + Vector((0.0, sh_y - 0.012, sh_z + 0.036)), h + Vector((0.026, sh_y - 0.005, sh_z + 0.032))],
        [0.0068, 0.0075, 0.0068], m_gold_frame, "Head", segs=8, subsurf=0,
    )
    b.prop_tube(
        [h + Vector((-0.022, sh_y - 0.003, sh_z + 0.008)), h + Vector((0.0, sh_y - 0.010, sh_z + 0.012)), h + Vector((0.022, sh_y - 0.003, sh_z + 0.008))],
        [0.0055, 0.0062, 0.0055], m_gold_frame, "Head", segs=8, subsurf=0,
    )

    # 7) TAILORED OPEN BURGUNDY SUIT JACKET (敞怀西装 + 宽翻领 + 复古敞领衬衫 + 口袋巾 + 皮带金扣!)
    # (a) Crisp 3D retro cream-gold shirt front inset + popped open collar flaps (zero voxel blur!)
    bm_shf = bmesh.new()
    nsu, nsv = 7, 8
    sf_o, sf_i = [], []
    for iv in range(nsv):
        vv = iv / (nsv - 1)
        zs = 0.852 + vv * (1.418 - 0.852)
        hw = 0.095 + 0.022 * smoothstep(0.4, 1.0, vv)
        orow, irow = [], []
        for iu in range(nsu):
            uu = -1.0 + 2.0 * (iu / (nsu - 1))
            xs = uu * hw
            ys = torso_front_y(xs, zs, shrink=0.996) - 0.007
            orow.append(bm_shf.verts.new((xs, ys, zs)))
            irow.append(bm_shf.verts.new((xs, ys + 0.014, zs)))
        sf_o.append(orow)
        sf_i.append(irow)
    for iv in range(nsv - 1):
        for iu in range(nsu - 1):
            bm_shf.faces.new((sf_o[iv][iu], sf_o[iv][iu + 1], sf_o[iv + 1][iu + 1], sf_o[iv + 1][iu]))
            bm_shf.faces.new((sf_i[iv][iu], sf_i[iv + 1][iu], sf_i[iv + 1][iu + 1], sf_i[iv][iu + 1]))
    b._add_prop_bm(bm_shf, m_shirt, torso_w, subsurf=1, smooth=True)
    # Subtle vintage shirt center placket & two vertical retro pin-stripes
    for xs_p, mat_p in ((0.0, m_shirt_accent), (-0.045, m_shirt_accent), (0.045, m_shirt_accent)):
        st_pts = [Vector((xs_p, torso_front_y(xs_p, 0.855 + (i / 6.0) * 0.50, shrink=0.998) - 0.009, 0.855 + (i / 6.0) * 0.50)) for i in range(7)]
        b.prop_tube(st_pts, [0.0042 if xs_p == 0.0 else 0.0026] * 7, mat_p, torso_w, segs=6, subsurf=0)

    for sx in (-1.0, 1.0):
        b.prop_box(
            Vector((sx * 0.095, -0.136, 1.448)), (0.078, 0.022, 0.074),
            m_shirt, "Chest", rot=(0.34, sx * 0.24, -sx * 0.42), bevel=0.006, subsurf=1,
        )

    # (b) Layered 3D open front suit panels (left & right curving cleanly over portly torso, open down front!)
    for sx in (-1.0, 1.0):
        bm_pnl = bmesh.new()
        nu_p, nv_p = 7, 9
        p_out, p_in = [], []
        for iv in range(nv_p):
            vv = iv / (nv_p - 1)
            zp = 0.725 + vv * (1.410 - 0.725)
            # Open front V-gap: wider at upper chest (showing big gold chain!), slightly closer near waist, flared open at bottom!
            x_inner = 0.078 + 0.036 * smoothstep(0.55, 1.0, vv) + 0.026 * (1.0 - smoothstep(0.0, 0.24, vv))
            rx_z, _, _ = sample_torso(zp)
            x_outer = min(rx_z * 0.94, 0.252)
            orow, irow = [], []
            for iu in range(nu_p):
                uu = iu / (nu_p - 1)
                xp = sx * (x_inner + uu * (x_outer - x_inner))
                yp = torso_front_y(xp, zp, shrink=1.005) - 0.015
                orow.append(bm_pnl.verts.new((xp, yp, zp)))
                irow.append(bm_pnl.verts.new((xp, yp + 0.016, zp)))
            p_out.append(orow)
            p_in.append(irow)
        for iv in range(nv_p - 1):
            for iu in range(nu_p - 1):
                if sx > 0:
                    bm_pnl.faces.new((p_out[iv][iu], p_out[iv][iu + 1], p_out[iv + 1][iu + 1], p_out[iv + 1][iu]))
                    bm_pnl.faces.new((p_in[iv][iu], p_in[iv + 1][iu], p_in[iv + 1][iu + 1], p_in[iv][iu + 1]))
                else:
                    bm_pnl.faces.new((p_out[iv][iu], p_out[iv + 1][iu], p_out[iv + 1][iu + 1], p_out[iv][iu + 1]))
                    bm_pnl.faces.new((p_in[iv][iu], p_in[iv][iu + 1], p_in[iv + 1][iu + 1], p_in[iv + 1][iu]))
        for iu in range(nu_p - 1):
            bm_pnl.faces.new((p_out[0][iu], p_in[0][iu], p_in[0][iu + 1], p_out[0][iu + 1]))
            bm_pnl.faces.new((p_out[-1][iu], p_out[-1][iu + 1], p_in[-1][iu + 1], p_in[-1][iu]))
        for iv in range(nv_p - 1):
            bm_pnl.faces.new((p_out[iv][0], p_out[iv + 1][0], p_in[iv + 1][0], p_in[iv][0]))
            bm_pnl.faces.new((p_out[iv][-1], p_in[iv][-1], p_in[iv + 1][-1], p_out[iv + 1][-1]))
        b._add_prop_bm(bm_pnl, m_suit, torso_w, subsurf=1, smooth=True)

        # (c) Crisp flat sculpted tailored notched suit lapels flush along inner front edge!
        bm_lap = bmesh.new()
        n_lv = 9
        lo_g, li_g = [], []
        for iv in range(n_lv):
            t = iv / (n_lv - 1)
            zl = 1.00 + t * 0.445
            x_in = sx * (0.080 + 0.036 * smoothstep(0.45, 1.0, t))
            # Classic notched lapel flare widening cleanly across mid-chest!
            lap_w = 0.022 + 0.052 * math.sin(t * math.pi * 0.88)
            x_out = sx * (abs(x_in) + lap_w)
            y_in = torso_front_y(x_in, zl, shrink=1.005) - 0.023
            y_out = torso_front_y(x_out, zl, shrink=1.005) - 0.022
            th = 0.012
            if sx > 0:
                orow = [bm_lap.verts.new((x_in, y_in, zl)), bm_lap.verts.new((x_out, y_out, zl))]
                irow = [bm_lap.verts.new((x_in, y_in + th, zl)), bm_lap.verts.new((x_out, y_out + th, zl))]
            else:
                orow = [bm_lap.verts.new((x_out, y_out, zl)), bm_lap.verts.new((x_in, y_in, zl))]
                irow = [bm_lap.verts.new((x_out, y_out + th, zl)), bm_lap.verts.new((x_in, y_in + th, zl))]
            lo_g.append(orow)
            li_g.append(irow)
        for iv in range(n_lv - 1):
            bm_lap.faces.new((lo_g[iv][0], lo_g[iv][1], lo_g[iv + 1][1], lo_g[iv + 1][0]))
            bm_lap.faces.new((li_g[iv][0], li_g[iv + 1][0], li_g[iv + 1][1], li_g[iv][1]))
            bm_lap.faces.new((lo_g[iv][0], li_g[iv][0], li_g[iv + 1][0], lo_g[iv + 1][0]))
            bm_lap.faces.new((lo_g[iv][1], lo_g[iv + 1][1], li_g[iv + 1][1], li_g[iv][1]))
        bm_lap.faces.new((lo_g[0][0], li_g[0][0], li_g[0][1], lo_g[0][1]))
        bm_lap.faces.new((lo_g[-1][0], lo_g[-1][1], li_g[-1][1], li_g[-1][0]))
        b._add_prop_bm(bm_lap, m_lapel, torso_w, subsurf=1, smooth=True)

        # Tailored lower suit coat flap pockets hugging front panels flush!
        zp_f = 0.875
        xp_f = sx * 0.145
        yp_f = torso_front_y(xp_f, zp_f, shrink=1.005) - 0.018
        b.prop_box(Vector((xp_f, yp_f, zp_f)), (0.088, 0.014, 0.026), m_lapel, torso_w, rot=(0.0, 0.0, -sx * 0.52), bevel=0.004, subsurf=1)

        # Two gleaming gold suit buttons on front coat edges!
        for zb in (0.98, 1.07):
            xb = sx * 0.092
            yb = torso_front_y(xb, zb, shrink=1.005) - 0.024
            b.prop_cone(Vector((xb, yb, zb)), 0.013, 0.013, 0.008, m_gold_frame, torso_w, segs=12, rot=(math.pi * 0.5, 0.0, -sx * 0.18), subsurf=0)

    # Rear tailored burgundy suit collar wrapping cleanly behind neck
    rear_col_pts = []
    for i in range(11):
        a = math.radians(-15.0 + i * 21.0)
        rear_col_pts.append(Vector((math.cos(a) * 0.148, -0.020 + math.sin(a) * 0.142, 1.454)))
    b.prop_tube(rear_col_pts, [0.020] * 11, m_lapel, "Chest", segs=10, subsurf=1)

    # Rear suit hem tail wrapping back of hips flush (bound to Hips)
    bm_bh = bmesh.new()
    n_bh = 16
    bh_rows = [(0.735, 0.242, 0.198, -0.044), (0.810, 0.252, 0.208, -0.048)]
    bho, bhi = [], []
    for zb_h, rxb, ryb, yob in bh_rows:
        orow, irow = [], []
        for k in range(n_bh):
            a = math.radians(4.0 + (172.0 * k) / (n_bh - 1))
            ca, sa = math.cos(a), math.sin(a)
            orow.append(bm_bh.verts.new((ca * rxb, yob + sa * ryb, zb_h)))
            irow.append(bm_bh.verts.new((ca * (rxb - 0.016), yob + sa * (ryb - 0.016), zb_h)))
        bho.append(orow)
        bhi.append(irow)
    for k in range(n_bh - 1):
        bm_bh.faces.new((bho[0][k], bho[0][k + 1], bho[1][k + 1], bho[1][k]))
        bm_bh.faces.new((bhi[0][k], bhi[1][k], bhi[1][k + 1], bhi[0][k + 1]))
        bm_bh.faces.new((bho[0][k], bhi[0][k], bhi[0][k + 1], bho[0][k + 1]))
        bm_bh.faces.new((bho[1][k], bho[1][k + 1], bhi[1][k + 1], bhi[1][k]))
    b._add_prop_bm(bm_bh, m_suit, "Hips", subsurf=1, smooth=True)

    # Crisp white folded breast pocket square on left chest (+X)!
    yp_sq = torso_front_y(0.155, 1.245, shrink=1.01) - 0.023
    b.prop_box(Vector((0.155, yp_sq, 1.236)), (0.068, 0.012, 0.016), m_lapel, torso_w, rot=(0.0, 0.0, -0.35), bevel=0.004, subsurf=0)
    b.prop_box(Vector((0.155, yp_sq - 0.002, 1.254)), (0.050, 0.010, 0.026), m_pocket, torso_w, rot=(0.0, 0.14, -0.35), bevel=0.004, subsurf=0)

    # Boss leather belt + gleaming gold buckle peeking right between the open suit panels!
    y_bkl = torso_front_y(0.0, 0.845, shrink=1.00) - 0.012
    b.prop_box(Vector((0.0, y_bkl, 0.845)), (0.165, 0.022, 0.042), m_belt, torso_w, bevel=0.006, subsurf=1)
    b.prop_box(Vector((0.0, y_bkl - 0.008, 0.845)), (0.068, 0.020, 0.048), m_gold_frame, torso_w, bevel=0.006, subsurf=1)

    # 8) SIGNATURE CHUNKY CUBAN-LINK BIG GOLD CHAIN + HEAVY GOLD BOSS MEDALLION ("胸前大金链子")!
    # 23 interlocking thick metallic gold links draping in a proud U-catenary over open chest!
    n_links = 23
    chain_pts = []
    for i in range(n_links):
        t = i / (n_links - 1)  # 0 (left neck) -> 0.5 (mid chest bottom) -> 1 (right neck)
        s = (t - 0.5) * 2.0    # -1 .. +1
        xc = s * 0.118
        zc = 1.195 + 0.250 * (s * s)
        yc = torso_front_y(xc, zc, shrink=1.01) - 0.020 - 0.010 * (1.0 - s * s)
        chain_pts.append(Vector((xc, yc, zc)))
    for i in range(n_links):
        p_c = chain_pts[i]
        if i == 0:
            tang = (chain_pts[1] - chain_pts[0]).normalized()
        elif i == n_links - 1:
            tang = (chain_pts[-1] - chain_pts[-2]).normalized()
        else:
            tang = (chain_pts[i + 1] - chain_pts[i - 1]).normalized()
        ang_y = math.atan2(tang.z, tang.x)
        twist = 0.52 if (i % 2 == 0) else -0.52
        b.prop_torus(
            p_c, 0.0165, 0.0078, m_gold_chain, torso_w,
            maj_s=14, min_s=8,
            rot=(math.pi * 0.5 + twist, ang_y, 0.0),
            scale=(1.25, 0.86, 1.0),
        )
    # Heavy gleaming octagonal/round gold boss medallion hanging right at center-chest!
    p_med = chain_pts[n_links // 2] + Vector((0.0, -0.010, -0.036))
    b.prop_cone(p_med, 0.036, 0.034, 0.014, m_gold_chain, torso_w, segs=8, rot=(math.pi * 0.5, 0.0, 0.0), subsurf=0)
    b.prop_torus(p_med + Vector((0.0, -0.006, 0.0)), 0.028, 0.006, m_gold_frame, torso_w, maj_s=16, min_s=8, rot=(math.pi * 0.5, 0.0, 0.0))

    # 9) TAILORED SLEEVE CUFFS + LEFT-WRIST CHUNKY GOLD BOSS WRISTWATCH ("金色大腕表")!
    for sx, side in ((1.0, "L"), (-1.0, "R")):
        p_wr = anc[f"Hand.{side}"]
        b.prop_cone(p_wr + Vector((-sx * 0.056, 0.0, 0.0)), 0.068, 0.062, 0.058, m_suit, f"LowerArm.{side}", segs=16, rot=(0.0, sx * math.pi * 0.5, 0.0), subsurf=1)
        b.prop_cone(p_wr + Vector((-sx * 0.022, 0.0, 0.0)), 0.056, 0.054, 0.028, m_cuff, f"LowerArm.{side}", segs=16, rot=(0.0, sx * math.pi * 0.5, 0.0), subsurf=0)
    # Gold boss watch on LEFT wrist (LowerArm.L)
    p_w = anc["Hand.L"] + Vector((-0.020, 0.0, 0.0))
    b.prop_torus(p_w, 0.058, 0.011, m_gold_watch, "LowerArm.L", maj_s=20, min_s=8, rot=(0.0, math.pi * 0.5, 0.0), scale=(1.0, 1.0, 1.05))
    b.prop_cone(p_w + Vector((0.0, 0.0, 0.060)), 0.028, 0.026, 0.016, m_gold_watch, "LowerArm.L", segs=16, subsurf=0)
    b.prop_cone(p_w + Vector((0.0, 0.0, 0.068)), 0.021, 0.021, 0.005, m_watch_dial, "LowerArm.L", segs=16, subsurf=0)

    # 10) POLISHED BLACK LEATHER DRESS SHOES (Foot.L / Foot.R, grounded cleanly at Z=0.0!)
    for sgn, side in ((1.0, "L"), (-1.0, "R")):
        p_ft = anc[f"Foot.{side}"]
        sx_c = p_ft.x + sgn * 0.008
        sy_b = p_ft.y + 0.088
        sy_f = p_ft.y - 0.228  # sleek dress-shoe silhouette!
        # Flat leather sole & low stacked dress heel
        bm_sole = make_shoe_loft(sx_c, [
            (0.000, 0.074, sy_f + 0.006, sy_b - 0.004),
            (0.018, 0.078, sy_f,         sy_b),
        ], n_s=16, toe_taper=-0.18)
        b._add_prop_bm(bm_sole, m_sole, f"Foot.{side}", subsurf=1, smooth=True)
        # Sleek glossy polished leather upper
        bm_up = make_shoe_loft(sx_c, [
            (0.016, 0.076, sy_f + 0.004, sy_b - 0.004),
            (0.052, 0.074, sy_f + 0.014, sy_b - 0.008),
            (0.084, 0.066, sy_f + 0.078, sy_b - 0.012),
            (0.116, 0.060, sy_f + 0.134, sy_b - 0.018),
        ], n_s=16, toe_taper=-0.22)
        b._add_prop_bm(bm_up, m_shoe, f"Foot.{side}", subsurf=1, smooth=True)
        # Sleek gold loafer horsebit buckle across instep!
        b.prop_box(Vector((sx_c, p_ft.y - 0.095, 0.092)), (0.064, 0.016, 0.010), m_gold_frame, f"Foot.{side}", rot=(0.32, 0.0, 0.0), bevel=0.003, subsurf=0)

    b.finish("Avatar10_FanDebiao", paint_fdb_body, voxel_size=0.015, smooth_iters=10, decimate_ratio=0.44, roughness=0.76, coat=0.06)
    return export_avatar_glb("avatar_10.glb")


# =============================================================================
# AVATAR 11: 马大帅 (MA DASHUAI — Honest 90s Northeast Working Man!)
# =============================================================================
def build_avatar_11_madashuai() -> dict:
    arm, anc = load_clean_armature()
    b = OrganicAvatarBuilder(arm, anc)

    # 1) Lean, sturdy, grounded working-man physique (visibly trimmer than portly Fan Debiao!)
    torso_prof = [
        (0.73, 0.198, 0.162, -0.036),  # lean rugged hips
        (0.84, 0.208, 0.172, -0.040),  # work-jacket waist
        (0.98, 0.218, 0.180, -0.044),  # sturdy straight midsection
        (1.13, 0.228, 0.184, -0.042),  # lean strong chest
        (1.27, 0.232, 0.182, -0.038),  # square honest shoulders
        (1.36, 0.222, 0.172, -0.034),  # jacket shoulder seam
        (1.43, 0.168, 0.140, -0.028),  # collar slope
        (1.47, 0.118, 0.114, -0.026),  # neck root
    ]
    b.body_loft(torso_prof, segs=32)
    sample_torso, torso_front_y = make_torso_sampler(torso_prof)

    # Sturdy vintage work-jacket sleeves + warm sun-tanned hands
    b.add_seamless_arms(r_sh=0.088, r_el=0.074, r_wr=0.048, hand_hex=0xD89D76, hand_scale=0.96)
    # Durable straight coarse dark cotton trousers
    b.add_trouser_legs(r_hip=0.086, r_kn=0.074, r_ank=0.060, fullness=0.96)

    # 2) Dedicated Sculpted Honest Warm Head (leaner cheekbones, sincere warm smile, weathered charm!)
    h = anc["Head"] + Vector((0.0, -0.004, 0.146))
    rx_b, ry_b, rz_b = 0.182, 0.194, 0.216

    def eval_mds_head(u_in: Vector) -> Vector:
        ux, uy, uz = u_in.x, u_in.y, u_in.z
        x = ux * rx_b
        y = uy * ry_b
        z = uz * rz_b

        # Honest structured cheekbones & slightly squarer sturdy Northeast jaw
        cheek_bone = (
            math.exp(-((abs(ux) - 0.62) / 0.26) ** 2)
            * math.exp(-((uz + 0.08) / 0.22) ** 2)
            * smoothstep(0.25, -0.35, uy)
        )
        x += math.copysign(0.011 * cheek_bone, ux) if abs(ux) > 1e-4 else 0.0
        y -= 0.010 * cheek_bone

        # Trim lower cheek hollow & sturdy chin taper
        jaw_taper = smoothstep(-0.34, -0.92, uz)
        x *= 1.0 - 0.15 * jaw_taper

        nape_in = smoothstep(0.20, 0.78, uy) * smoothstep(-0.36, -0.82, uz)
        y -= 0.022 * nape_in

        fm = smoothstep(-0.18, -0.56, uy)
        if fm > 0.001:
            fx, fz = ux, uz
            # Expressive earnest brow arch (slightly raised inward — sincere & warm-hearted!)
            brow_z = 0.145 - 0.035 * clamp01((abs(fx) - 0.10) / 0.34)
            brow = math.exp(-((fz - brow_z) / 0.055) ** 2) * smoothstep(0.04, 0.14, abs(fx)) * (1.0 - smoothstep(0.42, 0.56, abs(fx)))
            y -= 0.010 * brow * fm

            # Friendly eye sockets & warm smiling lower eyelids (笑眼卧蚕)
            sock = gauss(abs(fx) - 0.285, fz - 0.00, 0.120, 0.068)
            bag = gauss(abs(fx) - 0.290, fz + 0.085, 0.115, 0.036)
            y += 0.013 * sock * fm
            y -= 0.008 * bag * fm

            # Honest solid nose
            bridge = gauss(fx, fz + 0.05, 0.064, 0.125)
            tip = gauss(fx, fz + 0.195, 0.092, 0.072)
            wings = gauss(abs(fx) - 0.092, fz + 0.222, 0.045, 0.036)
            y -= (0.014 * bridge + 0.026 * tip + 0.012 * wings) * fm

            # Warm, genuine honest upturned smile!
            fx_c = max(-0.26, min(0.26, fx))
            z_m = -0.388 + 1.08 * (fx_c * fx_c)
            m_w = math.exp(-((fx / 0.225) ** 4))
            up_lip = math.exp(-((fz - (z_m + 0.026)) / 0.028) ** 2) * m_w
            lo_lip = math.exp(-((fz - (z_m - 0.030)) / 0.032) ** 2) * math.exp(-((fx / 0.185) ** 4))
            m_seam = math.exp(-((fz - z_m) / 0.013) ** 2) * m_w
            y -= (0.013 * up_lip + 0.015 * lo_lip) * fm
            y += 0.0085 * m_seam * fm

            chin = gauss(fx, fz + 0.60, 0.18, 0.11)
            y -= 0.017 * chin * fm

        return h + Vector((x, y, z))

    c_skin = hex_rgb_lin(0xD89D76)       # Warm weathered outdoorsy tan skin
    c_skin_hi = hex_rgb_lin(0xEBB692)
    c_skin_sh = hex_rgb_lin(0xA46848)
    c_cheek = hex_rgb_lin(0xCB755A)      # Healthy Northeast wind-kissed cheeks
    c_lip = hex_rgb_lin(0xBA6858)
    c_mouth = hex_rgb_lin(0x52271D)
    c_hair_fade = hex_rgb_lin(0x2A2625)

    def paint_mds_head(vi: int, p: Vector, n: Vector, is_ear: bool):
        d = p - h
        u = Vector((d.x / rx_b, d.y / ry_b, d.z / rz_b))
        ul = u.length or 1.0
        ux, uy, uz = u.x / ul, u.y / ul, u.z / ul
        if p.z < h.z - 0.175 and not is_ear:
            return mix_rgb(c_skin_sh, c_skin, 0.45 + 0.42 * smoothstep(h.z - 0.24, h.z - 0.17, p.z))
        col = mix_rgb(c_skin, c_skin_hi, smoothstep(-0.1, 0.72, n.z) * 0.28)
        if is_ear:
            t_bowl = smoothstep(0.018, -0.016, d.y - 0.012) * (1.0 - smoothstep(0.018, 0.040, abs(d.z + 0.018)))
            return mix_rgb(col, c_skin_sh, t_bowl * 0.54)
        # Clean short hair fade on lower back & sides beneath cap
        if uy > 0.18 and uz > -0.55:
            t_back_h = smoothstep(0.18, 0.45, uy) * smoothstep(-0.55, -0.30, uz)
            col = mix_rgb(col, c_hair_fade, t_back_h * 0.88)
        fm = smoothstep(-0.18, -0.56, uy)
        if fm > 0.001:
            fx, fz = ux, uz
            t_chk = (gauss(fx - 0.38, fz + 0.17, 0.21, 0.17) + gauss(fx + 0.38, fz + 0.17, 0.21, 0.17)) * fm
            col = mix_rgb(col, c_cheek, clamp01(t_chk * 0.40))
            # Honest warm smile lines & forehead worry-smile crease
            t_nl = (gauss(abs(fx) - 0.245, fz + 0.29, 0.040, 0.125) * 0.42 + gauss(fx, fz - 0.26, 0.26, 0.022) * 0.25) * fm
            t_orb = gauss(abs(fx) - 0.285, fz + 0.00, 0.115, 0.062) * fm
            col = mix_rgb(col, c_skin_sh, clamp01(t_nl + t_orb * 0.30))
            fx_c = max(-0.26, min(0.26, fx))
            z_m = -0.388 + 1.08 * (fx_c * fx_c)
            m_w = math.exp(-((fx / 0.225) ** 4))
            t_lip = (math.exp(-((fz - (z_m + 0.024)) / 0.028) ** 2) + math.exp(-((fz - (z_m - 0.028)) / 0.032) ** 2)) * m_w * fm
            col = mix_rgb(col, c_lip, clamp01(t_lip * 0.56))
            t_seam = math.exp(-((fz - z_m) / 0.015) ** 2) * m_w * fm
            col = mix_rgb(col, c_mouth, clamp01(t_seam * 0.88))
        return col

    build_sculpted_head_common(
        arm, h, "Avatar11_MaDashuai_Head", rx_b, ry_b, rz_b,
        eval_mds_head, paint_mds_head,
        neck_rx=0.114, neck_ry=0.110, ear_x=0.180, ear_z=-0.018,
        ear_scale=(0.017, 0.036, 0.054), cuts=16,
    )

    # 3) Body vertex colors (90s Olive-Khaki Work Jacket + Plain Oatmeal Tee + Dark Coarse Pants!)
    c_jkt_hi = hex_rgb_lin(0x848768)    # Vintage Northeast olive-khaki grey work jacket!
    c_jkt_lo = hex_rgb_lin(0x696C52)    # Woven cotton crease/shadow
    c_tee = hex_rgb_lin(0xEAE2D0)       # Plain off-white crewneck undershirt
    c_pants_hi = hex_rgb_lin(0x323945)  # Durable coarse slate-navy work trousers
    c_pants_lo = hex_rgb_lin(0x232831)
    c_skin_w = hex_rgb_lin(0xD89D76)

    def paint_mds_body(p: Vector, _n: Vector):
        # Coarse dark work trousers cleanly tucked under 3D jacket hem waistband (zero bleed!)
        if p.z < 0.805:
            weave = 0.5 + 0.5 * math.sin(p.z * 32.0 + p.x * 26.0)
            return mix_rgb(c_pants_lo, c_pants_hi, 0.45 + 0.35 * weave)
        # Sleeve wrist -> hand
        if abs(p.x) > 0.512 and p.z > 1.22:
            return mix_rgb(c_jkt_lo, c_skin_w, smoothstep(0.512, 0.534, abs(p.x)))
        # Small plain crewneck undershirt V-peek right under top unbuttoned collar!
        if p.y < -0.10 and p.z > 1.335 and abs(p.x) < 0.068 * smoothstep(1.32, 1.44, p.z):
            return c_tee
        # Subtle vintage cotton work-jacket texture
        weave = 0.5 + 0.5 * math.sin(p.z * 38.0) * math.cos(p.x * 34.0)
        return mix_rgb(c_jkt_lo, c_jkt_hi, 0.48 + 0.34 * weave)

    # 4) Materials (Safe fabric names — matte authentic 90s texture!)
    m_cap = make_mat("mds_cap_cloth", 0x2F4058, roughness=0.86, coat=0.0)
    m_cap_brim = make_mat("mds_cap_brim", 0x253348, roughness=0.82, coat=0.02)
    m_hair = make_mat("mds_hair_short", 0x221F1E, roughness=0.84)
    m_brow = make_mat("mds_brow_hair", 0x201B19, roughness=0.80)
    m_mouth_ln = make_mat("mds_mouth_line", 0x76372C, roughness=0.58)
    m_sclera = make_mat("mds_sclera_wht", 0xF2EDE6, roughness=0.22, coat=0.35)
    m_iris = make_mat("mds_eye_iris", 0x1E1510, roughness=0.08, coat=0.95)
    m_glint = make_mat("mds_glint", 0xFFFFFF, roughness=0.05, emission_hex=0xFFFFFF, emission_strength=0.85)
    m_lid = make_mat("mds_eyelid_skin", 0xCB8F69, roughness=0.72)
    m_jkt = make_mat("mds_jacket_cloth", 0x7A7E61, roughness=0.86, coat=0.0)
    m_jkt_trim = make_mat("mds_jacket_trim", 0x62664D, roughness=0.88, coat=0.0)
    m_tee = make_mat("mds_shirt_crew", 0xECE5D4, roughness=0.84)
    m_btn = make_mat("mds_button_horn", 0x3A342A, roughness=0.45, coat=0.18)
    m_belt = make_mat("mds_belt_canvas", 0x35322C, roughness=0.82)
    m_brass = make_mat("mds_metal_brass", 0xB8964A, metallic=0.84, roughness=0.32)
    m_shoe_cvs = make_mat("mds_shoe_canvas", 0x2D362E, roughness=0.88)
    m_shoe_rub = make_mat("mds_shoe_rubber", 0xBC9458, roughness=0.76)
    m_shoe_pip = make_mat("mds_shoe_piping", 0xE2DAC6, roughness=0.80)

    def torso_w(co: Vector) -> dict[str, float]:
        return b.compute_organic_weights(co)

    # 5) WARM EARNEST EYES + THICK SINCERE EYEBROWS + HONEST WARM SMILE ("浓眉大眼、温暖憨厚")!
    b.prop_tube(
        [
            h + Vector((-0.052, -0.175, -0.074)),
            h + Vector((-0.018, -0.186, -0.086)),
            h + Vector(( 0.018, -0.186, -0.086)),
            h + Vector(( 0.052, -0.175, -0.074)),
        ],
        [0.0040, 0.0058, 0.0058, 0.0040], m_mouth_ln, "Head", segs=8, subsurf=1,
    )
    for sx in (-1.0, 1.0):
        ex = sx * 0.056
        ey = -0.184
        ez = 0.000
        # Friendly warm eyes
        b.prop_sphere(h + Vector((ex, ey, ez)), (0.031, 0.012, 0.025), m_sclera, "Head", rot=(0.0, 0.0, sx * 0.16), segs=16, rings=10)
        b.prop_sphere(h + Vector((ex * 0.98, ey - 0.008, ez)), (0.019, 0.010, 0.020), m_iris, "Head", rot=(0.0, 0.0, sx * 0.16), segs=14, rings=10)
        b.prop_sphere(h + Vector((ex - 0.005, ey - 0.016, ez + 0.006)), (0.0055, 0.004, 0.0055), m_glint, "Head", segs=8, rings=6)
        # Warm eyelids
        b.prop_tube(
            [h + Vector((ex - sx * 0.024, ey - 0.006, ez + 0.012)), h + Vector((ex, ey - 0.011, ez + 0.020)), h + Vector((ex + sx * 0.026, ey - 0.002, ez + 0.011))],
            [0.0042, 0.0058, 0.0042], m_lid, "Head", segs=8, subsurf=1,
        )
        # Signature thick earnest eyebrows ("浓眉" — slightly arched inward with honest warmth!)
        b.prop_tube(
            [
                h + Vector((sx * 0.026, -0.194, 0.044)),
                h + Vector((sx * 0.056, -0.192, 0.046)),
                h + Vector((sx * 0.088, -0.180, 0.038)),
                h + Vector((sx * 0.114, -0.162, 0.028)),
            ],
            [0.0092, 0.0112, 0.0098, 0.0060], m_brow, "Head", segs=8, subsurf=1,
        )

    # 6) ICONIC DEEP NAVY-SLATE 90s NORTHEAST FLAT CAP / NEWSBOY CAP ("复古前进帽 / 鸭舌帽") + SHORT HAIR RIM!
    # (a) Neat trim short hair rim peeking out naturally under the cap around temples & nape!
    bm_sh = bmesh.new()
    n_sh = 24
    sh_a0, sh_a1 = math.radians(-16.0), math.radians(196.0)
    sh_rows = [
        (0.196, 0.204,  0.068, 0.018),
        (0.194, 0.204,  0.016, 0.018),
        (0.184, 0.196, -0.054, 0.015),
        (0.162, 0.178, -0.116, 0.010),
    ]
    sho, shi = [], []
    for ri, (rx, ry, zr, th) in enumerate(sh_rows):
        orow, irow = [], []
        for k in range(n_sh):
            u = k / (n_sh - 1)
            a = sh_a0 + (sh_a1 - sh_a0) * u
            ca, sa = math.cos(a), math.sin(a)
            ear_up = 0.0
            if ri >= 1 and abs(ca) > 0.76 and sa < 0.35:
                ear_up = 0.042 * smoothstep(0.76, 0.94, abs(ca)) * (1.0 - smoothstep(-0.1, 0.35, sa))
            po = h + Vector((ca * rx, sa * ry + 0.010, zr + ear_up))
            pi = h + Vector((ca * (rx - th), sa * (ry - th) + 0.010, zr + ear_up))
            orow.append(bm_sh.verts.new(po))
            irow.append(bm_sh.verts.new(pi))
        sho.append(orow)
        shi.append(irow)
    for r in range(len(sh_rows) - 1):
        for k in range(n_sh - 1):
            bm_sh.faces.new((sho[r][k], sho[r + 1][k], sho[r + 1][k + 1], sho[r][k + 1]))
            bm_sh.faces.new((shi[r][k], shi[r][k + 1], shi[r + 1][k + 1], shi[r + 1][k]))
    for k in range(n_sh - 1):
        bm_sh.faces.new((sho[-1][k], shi[-1][k], shi[-1][k + 1], sho[-1][k + 1]))
    b._add_prop_bm(bm_sh, m_hair, "Head", subsurf=1, smooth=True)
    # Neat short temple tufts in front of ears
    for sx in (-1.0, 1.0):
        b.prop_box(h + Vector((sx * 0.174, -0.032, 0.022)), (0.020, 0.032, 0.072), m_hair, "Head", bevel=0.007, subsurf=1)

    # (b) Classic sculpted sloped flat-cap crown (wide puffed top sloping smoothly forward over visor!)
    bm_cap = bmesh.new()
    n_cu = 28
    # (rx, ry_front, ry_back, z_front, z_back) -> authentic sloped wedge silhouette of a 前进帽!
    cap_rings = [
        (0.194, 0.198, 0.214, 0.088, 0.052),  # snug headband base sitting cleanly above brows & wrapping back
        (0.218, 0.226, 0.228, 0.128, 0.126),  # soft puffed middle side-flare
        (0.222, 0.246, 0.222, 0.162, 0.194),  # iconic forward-leaning flat-cap overhang!
        (0.178, 0.204, 0.184, 0.192, 0.232),  # broad flat-ish sloped top crown
        (0.088, 0.104, 0.096, 0.214, 0.242),  # upper crown dome
    ]
    c_rows = []
    for ri, (rx, ryf, ryb, zf, zb) in enumerate(cap_rings):
        row = []
        for k in range(n_cu):
            a = (2.0 * math.pi * k) / n_cu
            ca, sa = math.cos(a), math.sin(a)
            # Smoothly interpolate front (-Y, sa=-1) vs back (+Y, sa=+1)
            t_fb = 0.5 * (sa + 1.0)
            ry = ryf * (1.0 - t_fb) + ryb * t_fb
            zc = zf * (1.0 - t_fb) + zb * t_fb
            # Subtle 8-panel newsboy ribbing on upper crown!
            panel = 1.0 + 0.018 * abs(math.cos(a * 4.0)) * smoothstep(0.0, 0.7, ri / 4.0)
            row.append(bm_cap.verts.new(h + Vector((ca * rx * panel, sa * ry * panel + 0.002, zc))))
        c_rows.append(row)
    for r in range(len(cap_rings) - 1):
        for k in range(n_cu):
            k2 = (k + 1) % n_cu
            bm_cap.faces.new((c_rows[r][k], c_rows[r][k2], c_rows[r + 1][k2], c_rows[r + 1][k]))
    v_top = bm_cap.verts.new(h + Vector((0.0, 0.006, 0.244)))
    v_bot = bm_cap.verts.new(h + Vector((0.0, 0.006, 0.068)))
    for k in range(n_cu):
        k2 = (k + 1) % n_cu
        bm_cap.faces.new((c_rows[-1][k], c_rows[-1][k2], v_top))
        bm_cap.faces.new((c_rows[0][k2], c_rows[0][k], v_bot))
    b._add_prop_bm(bm_cap, m_cap, "Head", subsurf=1, smooth=True)

    # Classic fabric top button on crown + rear stitched cap band
    b.prop_sphere(h + Vector((0.0, 0.010, 0.248)), (0.022, 0.022, 0.011), m_cap_brim, "Head", segs=14, rings=8)

    # (c) Iconic naturally-pressed curved visor brim ("帽檐") extending forward (-Y) & curving gently downward!
    bm_br = bmesh.new()
    n_bu, n_bv = 17, 5
    b_top, b_bot = [], []
    for iv in range(n_bv):
        vv = iv / (n_bv - 1)  # 0 (attached at forehead) -> 1 (front edge of visor!)
        trow, brow_v = [], []
        for iu in range(n_bu):
            uu = -1.0 + 2.0 * (iu / (n_bu - 1))  # -1 .. +1 left-right
            ang = uu * math.radians(66.0)
            # Visor juts cleanly 10.5cm forward at center, tapering gracefully to temples
            ext = (0.015 + 0.105 * vv) * (1.0 - 0.62 * (uu * uu))
            bx = math.sin(ang) * (0.188 + 0.022 * vv)
            by = -math.cos(ang) * 0.194 - ext
            # Gentle downward press + authentic slight center arch
            bz = 0.096 - 0.030 * vv - 0.024 * (uu * uu)
            th = 0.011 - 0.003 * vv
            trow.append(bm_br.verts.new(h + Vector((bx, by, bz))))
            brow_v.append(bm_br.verts.new(h + Vector((bx, by + 0.004, bz - th))))
        b_top.append(trow)
        b_bot.append(brow_v)
    for iv in range(n_bv - 1):
        for iu in range(n_bu - 1):
            bm_br.faces.new((b_top[iv][iu], b_top[iv][iu + 1], b_top[iv + 1][iu + 1], b_top[iv + 1][iu]))
            bm_br.faces.new((b_bot[iv][iu], b_bot[iv + 1][iu], b_bot[iv + 1][iu + 1], b_bot[iv][iu + 1]))
    for iu in range(n_bu - 1):
        bm_br.faces.new((b_top[-1][iu], b_top[-1][iu + 1], b_bot[-1][iu + 1], b_bot[-1][iu]))
        bm_br.faces.new((b_top[0][iu], b_bot[0][iu], b_bot[0][iu + 1], b_top[0][iu + 1]))
    for iv in range(n_bv - 1):
        bm_br.faces.new((b_top[iv][0], b_bot[iv][0], b_bot[iv + 1][0], b_top[iv + 1][0]))
        bm_br.faces.new((b_top[iv][-1], b_top[iv + 1][-1], b_bot[iv + 1][-1], b_bot[iv][-1]))
    b._add_prop_bm(bm_br, m_cap_brim, "Head", subsurf=1, smooth=True)

    # 7) 90s NORTHEAST VINTAGE KHAKI-OLIVE WORK JACKET DETAILS (翻领 + 门襟纽扣 + 双胸袋 + 下口袋 + 圆领内搭!)
    # (a) Plain off-white crewneck undershirt rim right at open throat
    tee_pts = []
    for i in range(9):
        a = math.radians(-140.0 + i * 12.5)
        tee_pts.append(Vector((math.cos(a) * 0.112, -0.032 + math.sin(a) * 0.112, 1.448)))
    b.prop_tube(tee_pts, [0.011] * 9, m_tee, "Chest", segs=8, subsurf=1)

    # (b) Crisp folded 3D turn-down vintage work-jacket collar ("翻领")
    col_back = []
    for i in range(13):
        a = math.radians(-28.0 + i * 19.6)
        col_back.append(Vector((math.cos(a) * 0.146, -0.024 + math.sin(a) * 0.136, 1.452)))
    b.prop_tube(col_back, [0.022] * 13, m_jkt, "Chest", segs=10, subsurf=1)
    for sx in (-1.0, 1.0):
        # Pointed fold-down shirt/work-jacket collar flaps left & right!
        b.prop_box(
            Vector((sx * 0.088, -0.150, 1.418)), (0.104, 0.024, 0.078),
            m_jkt, "Chest", rot=(0.45, sx * 0.24, -sx * 0.34), bevel=0.006, subsurf=1,
        )

    # (c) Full center-front vertical button placket ("门襟") + 5 vintage buttons!
    bm_plk = bmesh.new()
    nv_pl = 10
    pl_o, pl_i = [], []
    for iv in range(nv_pl):
        vv = iv / (nv_pl - 1)
        zp = 0.775 + vv * (1.375 - 0.775)
        yp = torso_front_y(0.0, zp, shrink=0.995) - 0.013
        row_o = [bm_plk.verts.new((-0.028, yp, zp)), bm_plk.verts.new((0.028, yp, zp))]
        row_i = [bm_plk.verts.new((-0.028, yp + 0.016, zp)), bm_plk.verts.new((0.028, yp + 0.016, zp))]
        pl_o.append(row_o)
        pl_i.append(row_i)
    for iv in range(nv_pl - 1):
        bm_plk.faces.new((pl_o[iv][0], pl_o[iv][1], pl_o[iv + 1][1], pl_o[iv + 1][0]))
        bm_plk.faces.new((pl_i[iv][0], pl_i[iv + 1][0], pl_i[iv + 1][1], pl_i[iv][1]))
        bm_plk.faces.new((pl_o[iv][0], pl_i[iv][0], pl_i[iv + 1][0], pl_o[iv + 1][0]))
        bm_plk.faces.new((pl_o[iv][1], pl_o[iv + 1][1], pl_i[iv + 1][1], pl_i[iv][1]))
    bm_plk.faces.new((pl_o[0][0], pl_i[0][0], pl_i[0][1], pl_o[0][1]))
    bm_plk.faces.new((pl_o[-1][0], pl_o[-1][1], pl_i[-1][1], pl_i[-1][0]))
    b._add_prop_bm(bm_plk, m_jkt_trim, torso_w, subsurf=1, smooth=True)

    for zb in (0.84, 0.96, 1.08, 1.20, 1.32):
        yb = torso_front_y(0.0, zb, shrink=1.00) - 0.019
        b.prop_cone(Vector((0.0, yb, zb)), 0.0125, 0.0125, 0.008, m_btn, torso_w, segs=12, rot=(math.pi * 0.5, 0.0, 0.0), subsurf=0)

    # (d) Iconic symmetrical twin chest pockets ("双胸袋") with buttoned flaps + twin lower patch pockets!
    for sx in (-1.0, 1.0):
        # Upper chest pocket
        xc = sx * 0.118
        zc = 1.225
        yc = torso_front_y(xc, zc, shrink=1.00) - 0.015
        b.prop_box(Vector((xc, yc, zc)), (0.096, 0.020, 0.104), m_jkt, torso_w, rot=(0.0, 0.0, -sx * 0.34), bevel=0.006, subsurf=1)
        # Chest pocket buttoned flap
        b.prop_box(Vector((xc, yc - 0.006, zc + 0.042)), (0.100, 0.018, 0.036), m_jkt_trim, torso_w, rot=(0.06, 0.0, -sx * 0.34), bevel=0.005, subsurf=1)
        b.prop_cone(Vector((xc, yc - 0.015, zc + 0.034)), 0.009, 0.009, 0.007, m_btn, torso_w, segs=10, rot=(math.pi * 0.5, 0.0, -sx * 0.34), subsurf=0)

        # Lower front patch pocket
        xl = sx * 0.126
        zl = 0.915
        yl = torso_front_y(xl, zl, shrink=1.00) - 0.015
        b.prop_box(Vector((xl, yl, zl)), (0.106, 0.020, 0.114), m_jkt, torso_w, rot=(0.0, 0.0, -sx * 0.38), bevel=0.006, subsurf=1)
        b.prop_box(Vector((xl, yl - 0.005, zl + 0.046)), (0.108, 0.016, 0.026), m_jkt_trim, torso_w, rot=(0.0, 0.0, -sx * 0.38), bevel=0.004, subsurf=1)

    # (e) Structured work-jacket hem waistband + buttoned sleeve cuffs + simple waist belt
    bm_hem = bmesh.new()
    n_h = 28
    h_rows = []
    for zh, rxh, ryh, yoh in ((0.762, 0.214, 0.178, -0.038), (0.818, 0.220, 0.184, -0.041)):
        row = []
        for k in range(n_h):
            a = (2.0 * math.pi * k) / n_h
            row.append(bm_hem.verts.new((math.cos(a) * rxh, yoh + math.sin(a) * ryh, zh)))
        h_rows.append(row)
    for k in range(n_h):
        k2 = (k + 1) % n_h
        bm_hem.faces.new((h_rows[0][k], h_rows[0][k2], h_rows[1][k2], h_rows[1][k]))
    for idx_r, dz_c in ((0, 0.006), (-1, -0.006)):
        in_row = [bm_hem.verts.new((v.co.x * 0.88, -0.040 + (v.co.y + 0.040) * 0.88, v.co.z + dz_c)) for v in h_rows[idx_r]]
        for k in range(n_h):
            k2 = (k + 1) % n_h
            if idx_r == 0:
                bm_hem.faces.new((h_rows[0][k2], h_rows[0][k], in_row[k], in_row[k2]))
            else:
                bm_hem.faces.new((h_rows[-1][k], h_rows[-1][k2], in_row[k2], in_row[k]))
    b._add_prop_bm(bm_hem, m_jkt_trim, torso_w, subsurf=1, smooth=True)

    # Buttoned vintage work cuffs at both wrists
    for sx, side in ((1.0, "L"), (-1.0, "R")):
        p_wr = anc[f"Hand.{side}"]
        b.prop_cone(p_wr + Vector((-sx * 0.034, 0.0, 0.0)), 0.064, 0.058, 0.056, m_jkt_trim, f"LowerArm.{side}", segs=16, rot=(0.0, sx * math.pi * 0.5, 0.0), subsurf=1)
        b.prop_cone(p_wr + Vector((-sx * 0.032, 0.058, 0.0)), 0.009, 0.009, 0.007, m_btn, f"LowerArm.{side}", segs=10, rot=(math.pi * 0.5, 0.0, 0.0), subsurf=0)

    # 8) AUTHENTIC VINTAGE RUBBER-SOLED CLOTH / JIEFANG SHOES ("老式布鞋 / 胶底解放鞋", grounded at Z=0.0!)
    for sgn, side in ((1.0, "L"), (-1.0, "R")):
        p_ft = anc[f"Foot.{side}"]
        sx_c = p_ft.x + sgn * 0.008
        sy_b = p_ft.y + 0.086
        sy_f = p_ft.y - 0.212
        # Thick rugged tan-gum rubber outsole + foxing wall
        bm_rub = make_shoe_loft(sx_c, [
            (0.000, 0.080, sy_f + 0.005, sy_b - 0.004),
            (0.028, 0.084, sy_f,         sy_b),
        ], n_s=16, toe_taper=0.02)
        b._add_prop_bm(bm_rub, m_shoe_rub, f"Foot.{side}", subsurf=1, smooth=True)
        # Iconic Jiefang rubber toe bumper cap wrapping up front of toe!
        b.prop_sphere(Vector((sx_c, sy_f + 0.034, 0.034)), (0.072, 0.044, 0.030), m_shoe_rub, f"Foot.{side}", segs=16, rings=10)
        # Durable olive-charcoal canvas cloth shoe upper
        bm_cvs = make_shoe_loft(sx_c, [
            (0.026, 0.080, sy_f + 0.012, sy_b - 0.004),
            (0.060, 0.077, sy_f + 0.024, sy_b - 0.008),
            (0.090, 0.070, sy_f + 0.074, sy_b - 0.012),
            (0.118, 0.062, sy_f + 0.122, sy_b - 0.018),
        ], n_s=16, toe_taper=0.0)
        b._add_prop_bm(bm_cvs, m_shoe_cvs, f"Foot.{side}", subsurf=1, smooth=True)
        # Classic cream-beige canvas collar trim & simple shoe tongue/laces
        b.prop_torus(Vector((sx_c, p_ft.y - 0.012, 0.114)), 0.056, 0.010, m_shoe_pip, f"Foot.{side}", maj_s=18, min_s=8, scale=(1.02, 1.18, 0.85))
        for y_l, z_l in ((p_ft.y - 0.098, 0.096), (p_ft.y - 0.130, 0.082)):
            b.prop_box(Vector((sx_c, y_l, z_l)), (0.088, 0.014, 0.010), m_shoe_pip, f"Foot.{side}", rot=(0.28, 0.0, 0.0), bevel=0.003, subsurf=0)

    b.finish("Avatar11_MaDashuai", paint_mds_body, voxel_size=0.015, smooth_iters=10, decimate_ratio=0.44, roughness=0.84, coat=0.02)
    return export_avatar_glb("avatar_11.glb")


# =============================================================================
# LIVE BLENDER STUDIO SHOWCASE SCENE + DUAL PREVIEW RENDER
# =============================================================================
def setup_dual_showcase_and_render(preview_path: str) -> str:
    clear_scene_safe()
    col = bpy.context.scene.collection

    def import_and_pose(glb_path: str, loc_x: float, rot_z_deg: float, arm_pose_style: str):
        before = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=glb_path)
        bpy.context.view_layer.update()
        new_objs = [o for o in bpy.data.objects if o not in before]
        roots = [o for o in new_objs if o.parent is None]
        pivot = bpy.data.objects.new(f"Showcase_{arm_pose_style}", None)
        col.objects.link(pivot)
        pivot.location = Vector((loc_x, 0.0, 0.0))
        pivot.rotation_euler = Euler((0.0, 0.0, math.radians(rot_z_deg)), "XYZ")
        for r in roots:
            r.parent = pivot

        for o in new_objs:
            if o.type == "MESH" and o.data.shape_keys:
                for kb in o.data.shape_keys.key_blocks:
                    if kb.name in ("Grip.L", "Grip.R"):
                        kb.value = 0.16

        arm = next((o for o in new_objs if o.type == "ARMATURE"), None)
        if arm:
            def rot_bone(bname: str, rx: float, ry: float, rz: float):
                pb = arm.pose.bones.get(bname)
                if not pb:
                    return
                pb.rotation_mode = "QUATERNION"
                pb.rotation_quaternion = Euler((rx, ry, rz), "XYZ").to_quaternion()

            # Natural charismatic standing pose (arms relaxed down — NEVER T-pose!)
            if arm_pose_style == "fandebiao":
                # Confident Victoria Boss stance: chest slightly proud, left arm relaxed showing gold watch,
                # right arm resting confidently on hip/side, subtle jaunty head tilt!
                rot_bone("Torso", -0.04, 0.06, 0.0)
                rot_bone("Chest", -0.03, 0.05, 0.0)
                rot_bone("Head", 0.02, -0.10, 0.04)
                rot_bone("UpperArm.L", -1.18, -0.05, -0.14)
                rot_bone("LowerArm.L", 0.0, 0.0, -0.34)
                rot_bone("UpperArm.R", -1.12, 0.08, 0.16)
                rot_bone("LowerArm.R", 0.0, 0.0, 0.42)
                rot_bone("UpperLeg.L", -0.04, 0.0, 0.03)
                rot_bone("UpperLeg.R", -0.04, 0.0, -0.03)
            else:
                # Honest grounded Ma Dashuai stance: friendly open posture, relaxed arms!
                rot_bone("Torso", 0.02, -0.05, 0.0)
                rot_bone("Chest", 0.01, -0.04, 0.0)
                rot_bone("Head", -0.02, 0.08, -0.03)
                rot_bone("UpperArm.L", -1.24, -0.04, -0.10)
                rot_bone("LowerArm.L", 0.0, 0.0, -0.26)
                rot_bone("UpperArm.R", -1.22, 0.04, 0.12)
                rot_bone("LowerArm.R", 0.0, 0.0, 0.30)
                rot_bone("UpperLeg.L", -0.03, 0.0, 0.02)
                rot_bone("UpperLeg.R", -0.03, 0.0, -0.02)

    import_and_pose(os.path.join(OUT_DIR, "avatar_10.glb"), -0.52, -12.0, "fandebiao")
    import_and_pose(os.path.join(OUT_DIR, "avatar_11.glb"),  0.52,  12.0, "madashuai")

    # Clean studio cyclorama floor & warm subtle backdrop
    bm_fl = bmesh.new()
    bmesh.ops.create_grid(bm_fl, x_segments=2, y_segments=2, size=8.0)
    fl_mesh = bpy.data.meshes.new("StudioFloor")
    bm_fl.to_mesh(fl_mesh)
    bm_fl.free()
    m_floor = make_mat("StudioFloorMat", 0xD8D4CC, roughness=0.72, coat=0.05)
    fl_mesh.materials.append(m_floor)
    fl_obj = bpy.data.objects.new("StudioFloor", fl_mesh)
    col.objects.link(fl_obj)

    # 3-point warm studio lighting
    def add_light(name: str, ltype: str, loc: tuple[float, float, float], rot_deg: tuple[float, float, float], energy: float, color: tuple[float, float, float], size: float = 2.0):
        ldata = bpy.data.lights.new(name, type=ltype)
        ldata.energy = energy
        ldata.color = color
        if ltype == "AREA":
            ldata.size = size
        lobj = bpy.data.objects.new(name, ldata)
        col.objects.link(lobj)
        lobj.location = Vector(loc)
        lobj.rotation_euler = Euler(tuple(math.radians(a) for a in rot_deg), "XYZ")
        return lobj

    add_light("KeyLight", "AREA", (2.2, -3.2, 3.0), (52.0, 0.0, 32.0), 340.0, (1.0, 0.96, 0.90), size=2.4)
    add_light("FillLight", "AREA", (-2.6, -2.5, 2.0), (62.0, 0.0, -45.0), 150.0, (0.86, 0.93, 1.0), size=2.8)
    add_light("RimLight", "AREA", (0.0, 3.2, 2.6), (125.0, 0.0, 180.0), 220.0, (1.0, 0.94, 0.82), size=3.0)

    # Studio World soft gradient background
    world = bpy.context.scene.world
    if not world:
        world = bpy.data.worlds.new("StudioWorld")
        bpy.context.scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs["Color"].default_value = (0.14, 0.17, 0.23, 1.0)
        bg.inputs["Strength"].default_value = 0.85

    # Camera framed cleanly on both full-body characters (head-to-toe with studio headroom)!
    cam_data = bpy.data.cameras.new("PreviewCam")
    cam_data.lens = 42.0
    cam_obj = bpy.data.objects.new("PreviewCam", cam_data)
    col.objects.link(cam_obj)
    cam_pos = Vector((0.0, -4.55, 1.06))
    cam_target = Vector((0.0, 0.0, 0.96))
    cam_obj.location = cam_pos
    cam_obj.rotation_euler = (cam_target - cam_pos).to_track_quat("-Z", "Y").to_euler()
    bpy.context.scene.camera = cam_obj

    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x = 1600
    scene.render.resolution_y = 1000
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.filepath = preview_path
    scene.view_settings.view_transform = "AgX" if "AgX" in [i.identifier for i in scene.view_settings.bl_rna.properties["view_transform"].enum_items] else "Filmic"
    scene.view_settings.exposure = 0.15

    os.makedirs(os.path.dirname(preview_path), exist_ok=True)
    bpy.context.view_layer.update()
    bpy.ops.render.render(write_still=True)
    return preview_path


res_10 = build_avatar_10_fandebiao()
res_11 = build_avatar_11_madashuai()
preview_saved = setup_dual_showcase_and_render(PREVIEW_PATH)

result = {
    "avatar_10": res_10,
    "avatar_11": res_11,
    "preview": preview_saved,
}
'''


def main() -> int:
    parser = argparse.ArgumentParser(description="Build Fan Debiao & Ma Dashuai via Blender MCP")
    parser.add_argument("--host", default=DEFAULT_HOST)
    parser.add_argument("--port", type=int, default=DEFAULT_PORT)
    parser.add_argument(
        "--preview",
        default=os.path.join(REPO_ROOT, "fandebiao_madashuai_preview.png"),
        help="Absolute path to save the Blender studio preview PNG",
    )
    args = parser.parse_args()

    if not os.path.exists(TEMPLATE_GLB):
        print(f"ERROR: Template GLB not found: {TEMPLATE_GLB}", file=sys.stderr)
        return 1

    code = (
        BLENDER_BUILD_CODE
        .replace("__OUT_DIR__", repr(OUT_DIR))
        .replace("__TEMPLATE_GLB__", repr(TEMPLATE_GLB))
        .replace("__PREVIEW_PATH__", repr(os.path.abspath(args.preview)))
    )

    print(f"Connecting to Blender MCP at {args.host}:{args.port} ...")
    resp = send_blender_mcp(code, host=args.host, port=args.port, timeout=180.0)
    if resp.get("stdout"):
        print(resp["stdout"].rstrip())
    print(json.dumps(resp.get("result"), indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
