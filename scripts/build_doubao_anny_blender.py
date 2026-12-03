#!/usr/bin/env python3
"""Build 09 Doubao benchmark character (v2 polished) in Blender 5.3+ from Anny base mesh + textures,
re-rigged cleanly to the frozen 21-bone CharacterArmature + Grip.L / Grip.R shape keys.

Run with:
  blender -b --factory-startup -t 6 --python-exit-code 1 \
    --python scripts/build_doubao_anny_blender.py -- \
    --anny-dir /tmp/doubao-anny \
    --rig-blend /var/folders/_8/ylbchfln6m925rdhh4dt4rcr0000gn/T/vibe-moto-riders-5nis270q/source/rider-rig.blend \
    --out-dir /tmp/doubao-anny/build
"""

from __future__ import annotations

import argparse
import json
import math
import sys
from pathlib import Path

import bmesh
import bpy
import numpy as np
from mathutils import Euler, Matrix, Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
from doubao_head_1to1 import EYE_Z as HEAD_1TO1_EYE_Z, build_doubao_1to1_head_and_hair, generate_doubao_1to1_textures


def parse_args():
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    ap = argparse.ArgumentParser()
    ap.add_argument("--anny-dir", type=Path, required=True)
    ap.add_argument("--rig-blend", type=Path, required=True)
    ap.add_argument("--out-dir", type=Path, required=True)
    return ap.parse_args(argv)


def srgb_to_lin(c: float) -> float:
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_rgba(h: int) -> tuple[float, float, float, float]:
    return (
        srgb_to_lin(((h >> 16) & 255) / 255.0),
        srgb_to_lin(((h >> 8) & 255) / 255.0),
        srgb_to_lin((h & 255) / 255.0),
        1.0,
    )


def clamp01(x: float) -> float:
    return 0.0 if x < 0.0 else (1.0 if x > 1.0 else x)


def smoothstep(e0: float, e1: float, x: float) -> float:
    if abs(e1 - e0) < 1e-7:
        return 1.0 if x >= e1 else 0.0
    t = clamp01((x - e0) / (e1 - e0))
    return t * t * (3.0 - 2.0 * t)


def load_packed_image(path: str, colorspace: str = "sRGB") -> bpy.types.Image:
    img = bpy.data.images.load(path, check_existing=False)
    img.colorspace_settings.name = colorspace
    img.pack()
    return img


def make_pbr_mat(
    name: str,
    *,
    color_hex: int | None = None,
    albedo_path: str | None = None,
    roughness_path: str | None = None,
    normal_path: str | None = None,
    normal_strength: float = 0.35,
    roughness: float = 0.55,
    metallic: float = 0.0,
    coat: float = 0.0,
    specular: float = 0.45,
    subsurface: float = 0.0,
    uv_scale: tuple[float, float] = (1.0, 1.0),
) -> bpy.types.Material:
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    nodes = nt.nodes
    links = nt.links
    bsdf = next(n for n in nodes if n.type == "BSDF_PRINCIPLED")

    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = specular
    if subsurface > 0.0 and "Subsurface Weight" in bsdf.inputs:
        bsdf.inputs["Subsurface Weight"].default_value = subsurface
        if "Subsurface Scale" in bsdf.inputs:
            bsdf.inputs["Subsurface Scale"].default_value = 0.014

    mapping_out = None
    if uv_scale != (1.0, 1.0):
        tc = nodes.new("ShaderNodeTexCoord")
        mp = nodes.new("ShaderNodeMapping")
        mp.inputs["Scale"].default_value = (uv_scale[0], uv_scale[1], 1.0)
        links.new(tc.outputs["UV"], mp.inputs["Vector"])
        mapping_out = mp.outputs["Vector"]

    if albedo_path:
        tex = nodes.new("ShaderNodeTexImage")
        tex.image = load_packed_image(albedo_path, "sRGB")
        if mapping_out:
            links.new(mapping_out, tex.inputs["Vector"])
        links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    elif color_hex is not None:
        bsdf.inputs["Base Color"].default_value = hex_rgba(color_hex)

    if roughness_path:
        rtex = nodes.new("ShaderNodeTexImage")
        rtex.image = load_packed_image(roughness_path, "Non-Color")
        if mapping_out:
            links.new(mapping_out, rtex.inputs["Vector"])
        links.new(rtex.outputs["Color"], bsdf.inputs["Roughness"])

    if normal_path:
        ntex = nodes.new("ShaderNodeTexImage")
        ntex.image = load_packed_image(normal_path, "Non-Color")
        if mapping_out:
            links.new(mapping_out, ntex.inputs["Vector"])
        nmap = nodes.new("ShaderNodeNormalMap")
        nmap.inputs["Strength"].default_value = normal_strength
        links.new(ntex.outputs["Color"], nmap.inputs["Color"])
        links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])

    return mat


def bind_to_armature(obj: bpy.types.Object, arm: bpy.types.Object):
    obj.parent = arm
    obj.matrix_parent_inverse = arm.matrix_world.inverted()
    mod = obj.modifiers.new(name="Armature", type="ARMATURE")
    mod.object = arm


def assign_rigid_weight(obj: bpy.types.Object, bone_name: str):
    vg = obj.vertex_groups.get(bone_name) or obj.vertex_groups.new(name=bone_name)
    vg.add(list(range(len(obj.data.vertices))), 1.0, "REPLACE")


def set_smooth(obj: bpy.types.Object):
    obj.data.polygons.foreach_set("use_smooth", [True] * len(obj.data.polygons))
    obj.data.update()


def build_anny_body_mesh(
    name: str,
    v_tpose: np.ndarray,
    v_grip_l: np.ndarray,
    v_grip_r: np.ndarray,
    faces_quad: np.ndarray,
    uvs: np.ndarray,
    face_uvs: np.ndarray,
    weights_21: np.ndarray,
    bone_names: list[str],
    keep_face_mask: np.ndarray,
    mat: bpy.types.Material,
    arm: bpy.types.Object,
) -> tuple[bpy.types.Object, np.ndarray]:
    kept_faces = faces_quad[keep_face_mask]
    kept_fuvs = face_uvs[keep_face_mask]

    used_verts = np.unique(kept_faces.ravel())
    old_to_new = np.full(len(v_tpose), -1, dtype=np.int32)
    old_to_new[used_verts] = np.arange(len(used_verts), dtype=np.int32)
    remapped_faces = old_to_new[kept_faces]

    me = bpy.data.meshes.new(name)
    me.from_pydata(v_tpose[used_verts].tolist(), [], remapped_faces.tolist())
    me.materials.append(mat)

    uv_layer = me.uv_layers.new(name="UVMap")
    for fi, poly in enumerate(me.polygons):
        for k, li in enumerate(poly.loop_indices):
            uv_idx = int(kept_fuvs[fi, k])
            uv_layer.data[li].uv = (float(uvs[uv_idx, 0]), float(uvs[uv_idx, 1]))

    me.polygons.foreach_set("use_smooth", [True] * len(me.polygons))
    me.update()

    obj = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(obj)

    obj.shape_key_add(name="Basis", from_mix=False)
    sk_gl = obj.shape_key_add(name="Grip.L", from_mix=False)
    sk_gr = obj.shape_key_add(name="Grip.R", from_mix=False)
    sk_gl.data.foreach_set("co", v_grip_l[used_verts].ravel())
    sk_gr.data.foreach_set("co", v_grip_r[used_verts].ravel())
    sk_gl.value = 0.0
    sk_gr.value = 0.0

    for bi, bname in enumerate(bone_names):
        w = weights_21[used_verts, bi]
        nz = np.where(w > 1e-4)[0]
        if len(nz):
            vg = obj.vertex_groups.new(name=bname)
            for vi in nz:
                vg.add([int(vi)], float(w[vi]), "REPLACE")

    bind_to_armature(obj, arm)
    return obj, used_verts


def smooth_boundary_loops(bm: bmesh.BMesh, iters: int = 10, factor: float = 0.50):
    """Smooth open boundary edge loops in-place so garment hems/necklines/cuffs are razor-clean, never stair-stepped!"""
    for _ in range(iters):
        bverts = [v for v in bm.verts if v.is_boundary]
        new_co = {}
        for v in bverts:
            bnbrs = [e.other_vert(v).co for e in v.link_edges if e.is_boundary]
            if len(bnbrs) == 2:
                mid = (bnbrs[0] + bnbrs[1]) * 0.5
                new_co[v] = v.co.lerp(mid, factor)
        for v, co in new_co.items():
            v.co = co


def build_fitted_garment_from_body(
    name: str,
    v_tpose: np.ndarray,
    v_normals: np.ndarray,
    faces_quad: np.ndarray,
    weights_21: np.ndarray,
    bone_names: list[str],
    face_mask: np.ndarray,
    offset_fn,
    mat: bpy.types.Material,
    arm: bpy.types.Object,
    *,
    smooth_iters: int = 6,
    smooth_factor: float = 0.36,
    boundary_snap_fn=None,
    solidify_thickness: float = 0.0038,
    uv_scale: float = 2.6,
    return_boundary_loops: bool = False,
):
    kept_faces = faces_quad[face_mask]
    used_verts = np.unique(kept_faces.ravel())
    old_to_new = np.full(len(v_tpose), -1, dtype=np.int32)
    old_to_new[used_verts] = np.arange(len(used_verts), dtype=np.int32)
    remapped_faces = old_to_new[kept_faces]

    pts = v_tpose[used_verts].copy()
    nrms = v_normals[used_verts].copy()
    for i in range(len(pts)):
        off_n, extra = offset_fn(pts[i])
        pts[i] = pts[i] + nrms[i] * off_n + extra

    me = bpy.data.meshes.new(name)
    me.from_pydata(pts.tolist(), [], remapped_faces.tolist())
    me.materials.append(mat)
    me.update()

    bm = bmesh.new()
    bm.from_mesh(me)
    bm.verts.ensure_lookup_table()
    # Keep only largest connected component to drop any stray isolated triangles
    # Relax boundary loops first to eliminate quad-grid stair steps!
    smooth_boundary_loops(bm, iters=12, factor=0.52)
    if boundary_snap_fn is not None:
        for v in bm.verts:
            if v.is_boundary:
                boundary_snap_fn(v)
        smooth_boundary_loops(bm, iters=6, factor=0.45)

    # Interior drape smoothing (keeps smoothed boundary crisp!)
    for _ in range(smooth_iters):
        new_co = {}
        for v in bm.verts:
            if v.is_boundary or not v.link_edges:
                continue
            nbrs = [e.other_vert(v).co for e in v.link_edges]
            avg = sum(nbrs, Vector((0, 0, 0))) / len(nbrs)
            new_co[v] = v.co.lerp(avg, smooth_factor)
        for v, co in new_co.items():
            v.co = co
    bm.normal_update()

    # Extract ordered boundary loops if requested (for flush collar/cuff trim!)
    loops_out = []
    if return_boundary_loops:
        visited_e = set()
        for e in bm.edges:
            if not e.is_boundary or e in visited_e:
                continue
            loop_pts = []
            cur_e = e
            cur_v = e.verts[0]
            while True:
                visited_e.add(cur_e)
                loop_pts.append(cur_v.co.copy())
                nxt_v = cur_e.other_vert(cur_v)
                nxt_edges = [ed for ed in nxt_v.link_edges if ed.is_boundary and ed not in visited_e]
                if not nxt_edges:
                    break
                cur_v = nxt_v
                cur_e = nxt_edges[0]
            if len(loop_pts) >= 6:
                loops_out.append(loop_pts)

    uv_layer = bm.loops.layers.uv.new("UVMap")
    for f in bm.faces:
        for loop in f.loops:
            p = loop.vert.co
            if abs(p.x) > 0.18 and p.z > 1.22:
                ang = math.atan2(p.z - 1.36, p.y + 0.06)
                loop[uv_layer].uv = (p.x * uv_scale, (ang / (2 * math.pi) + 0.5) * uv_scale * 0.45)
            else:
                ang = math.atan2(p.x, -(p.y + 0.045))
                loop[uv_layer].uv = ((ang / (2 * math.pi) + 0.5) * uv_scale, p.z * uv_scale)

    bm.to_mesh(me)
    bm.free()

    me.polygons.foreach_set("use_smooth", [True] * len(me.polygons))
    me.update()

    obj = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(obj)

    for bi, bname in enumerate(bone_names):
        w = weights_21[used_verts, bi]
        nz = np.where(w > 1e-4)[0]
        if len(nz):
            vg = obj.vertex_groups.new(name=bname)
            for vi in nz:
                vg.add([int(vi)], float(w[vi]), "REPLACE")

    if solidify_thickness > 0.0:
        sol = obj.modifiers.new(name="Solidify", type="SOLIDIFY")
        sol.thickness = solidify_thickness
        sol.offset = 1.0
        sol.use_even_offset = True
        bpy.context.view_layer.objects.active = obj
        obj.select_set(True)
        bpy.ops.object.modifier_apply(modifier="Solidify")
        obj.select_set(False)

    set_smooth(obj)
    bind_to_armature(obj, arm)
    if return_boundary_loops:
        return obj, loops_out
    return obj


def build_eyeballs(lm: dict, iris_mat: bpy.types.Material, arm: bpy.types.Object) -> list[bpy.types.Object]:
    objs = []
    r = float(lm["eye_radius"]) * 1.05
    for side in ("L", "R"):
        c = Vector(lm[f"eye.{side}"])
        bm = bmesh.new()
        bmesh.ops.create_uvsphere(bm, u_segments=40, v_segments=28, radius=r)
        uv_layer = bm.loops.layers.uv.new("UVMap")
        for f in bm.faces:
            for loop in f.loops:
                p = loop.vert.co
                fwd = -p.y / max(r, 1e-5)
                nx = p.x / max(r, 1e-5)
                nz = p.z / max(r, 1e-5)
                if fwd >= 0.0:
                    theta = math.acos(max(-1.0, min(1.0, fwd)))
                    rad2 = math.hypot(nx, nz)
                    if rad2 > 1e-6:
                        # Scale slightly tighter so iris fills eye aperture nicely!
                        scale = (theta / (math.pi * 0.5)) * 0.56 / rad2
                        u = 0.5 + nx * scale
                        v = 0.5 + nz * scale
                    else:
                        u, v = 0.5, 0.5
                else:
                    u, v = 0.04, 0.04
                loop[uv_layer].uv = (u, v)

        me = bpy.data.meshes.new(f"Doubao_Eyeball_{side}")
        bm.to_mesh(me)
        bm.free()
        me.materials.append(iris_mat)
        obj = bpy.data.objects.new(f"Doubao_Eyeball_{side}", me)
        obj.location = c + Vector((0.0, -0.0014, 0.0))
        bpy.context.collection.objects.link(obj)
        set_smooth(obj)
        assign_rigid_weight(obj, "Head")
        bind_to_armature(obj, arm)
        objs.append(obj)
    return objs


def build_eyelashes_and_brows(
    lm: dict,
    v_body: np.ndarray,
    lash_mat: bpy.types.Material,
    brow_mat: bpy.types.Material,
    arm: bpy.types.Object,
) -> list[bpy.types.Object]:
    objs = []

    def surface_y(x: float, z: float, y_hint: float) -> float:
        d = (v_body[:, 0] - x) ** 2 + (v_body[:, 2] - z) ** 2
        near = v_body[d < 0.00018]
        if len(near):
            return float(near[:, 1].min())
        return y_hint

    for side, sgn in (("L", 1.0), ("R", -1.0)):
        ec = Vector(lm[f"eye.{side}"])
        er = float(lm["eye_radius"])

        # 1. Winged upper lash line hugging actual Anny upper eyelid
        bm = bmesh.new()
        n_seg = 20
        ring_prev = None
        for i in range(n_seg + 1):
            t = i / n_seg
            u = -1.0 + 2.22 * t
            x = ec.x + sgn * u * (er * 1.18)
            arch = math.sqrt(max(0.0, 1.0 - min(0.95, (u * 0.92) ** 2)))
            wing = 0.0024 * max(0.0, (u - 0.62) / 0.60) ** 1.35
            z = ec.z + er * (0.58 * arch + 0.05) + wing
            y0 = surface_y(x, z, ec.y - er * 0.95) - 0.0009
            thick = 0.0018 * (math.sin(min(1.0, t * 1.04) * math.pi) ** 0.55) + 0.0004
            flare = 0.0032 * (0.35 + 0.65 * t) * (1.0 - 0.30 * max(0.0, t - 0.85) / 0.15)

            ring = [
                bm.verts.new((x, y0 + 0.0010, z - thick * 0.55)),
                bm.verts.new((x, y0 - flare * 0.55, z + thick * 0.45)),
                bm.verts.new((x + sgn * 0.0012 * t, y0 - flare, z + thick * 1.10 + wing * 0.5)),
                bm.verts.new((x, y0 + 0.0012, z + thick * 0.55)),
            ]
            if ring_prev is not None:
                for k in range(4):
                    bm.faces.new((ring_prev[k], ring_prev[(k + 1) % 4], ring[(k + 1) % 4], ring[k]))
            ring_prev = ring

        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        me = bpy.data.meshes.new(f"Doubao_Lash_{side}")
        bm.to_mesh(me)
        bm.free()
        me.materials.append(lash_mat)
        obj = bpy.data.objects.new(f"Doubao_Lash_{side}", me)
        bpy.context.collection.objects.link(obj)
        set_smooth(obj)
        assign_rigid_weight(obj, "Head")
        bind_to_armature(obj, arm)
        objs.append(obj)

        # 2. Soft arched 3D eyebrows (single clean brow — no doubled texture shadow!)
        bm_b = bmesh.new()
        n_b = 16
        prev_r = None
        for i in range(n_b + 1):
            t = i / n_b
            u = -1.0 + 2.0 * t
            x = ec.x + sgn * (0.001 + u * 0.0225)
            z = ec.z + er * 1.72 + 0.0034 * (1.0 - (u - 0.12) ** 2) - 0.0016 * u
            y0 = surface_y(x, z, ec.y - er * 0.88) - 0.0004
            w_z = 0.0029 * (math.sin(t * math.pi) ** 0.52) * (1.08 - 0.34 * t)
            d_y = 0.0013 * (math.sin(t * math.pi) ** 0.45)
            ring = [
                bm_b.verts.new((x, y0 + 0.0010, z - w_z)),
                bm_b.verts.new((x, y0 - d_y, z)),
                bm_b.verts.new((x, y0 + 0.0010, z + w_z)),
                bm_b.verts.new((x, y0 + 0.0018, z)),
            ]
            if prev_r is not None:
                for k in range(4):
                    bm_b.faces.new((prev_r[k], prev_r[(k + 1) % 4], ring[(k + 1) % 4], ring[k]))
            prev_r = ring

        bmesh.ops.recalc_face_normals(bm_b, faces=bm_b.faces)
        me_b = bpy.data.meshes.new(f"Doubao_Brow_{side}")
        bm_b.to_mesh(me_b)
        bm_b.free()
        me_b.materials.append(brow_mat)
        obj_b = bpy.data.objects.new(f"Doubao_Brow_{side}", me_b)
        bpy.context.collection.objects.link(obj_b)
        set_smooth(obj_b)
        assign_rigid_weight(obj_b, "Head")
        bind_to_armature(obj_b, arm)
        objs.append(obj_b)

    return objs


def copy_nearest_weights(src_obj: bpy.types.Object, dst_obj: bpy.types.Object):
    """Copy smooth multi-bone vertex weights from src_obj to dst_obj by nearest vertex (keeps trims/buttons flush in pose!)."""
    src_verts = np.array([tuple(v.co) for v in src_obj.data.vertices], dtype=np.float32)
    dst_verts = np.array([tuple(v.co) for v in dst_obj.data.vertices], dtype=np.float32)
    src_groups = {g.index: g.name for g in src_obj.vertex_groups}

    # Pre-index source weights per vertex
    src_w = []
    for v in src_obj.data.vertices:
        src_w.append([(src_groups[g.group], g.weight) for g in v.groups if g.weight > 1e-4])

    for gname in src_groups.values():
        if not dst_obj.vertex_groups.get(gname):
            dst_obj.vertex_groups.new(name=gname)

    for di, p in enumerate(dst_verts):
        d2 = np.sum((src_verts - p) ** 2, axis=1)
        si = int(np.argmin(d2))
        for gname, w in src_w[si]:
            dst_obj.vertex_groups[gname].add([di], float(w), "REPLACE")


def build_silky_sculpted_bob_hair(
    lm: dict,
    v_body: np.ndarray,
    hair_mat: bpy.types.Material,
    arm: bpy.types.Object,
) -> list[bpy.types.Object]:
    """Build a silky, spike-free, explicitly double-walled asymmetric chin-length bob matching reference-09.png!

    Features:
    - Lush rounded salon-blown crown volume (+2.6cm above skull) with natural subtle parting dip at x = +0.016
    - Forehead hairline sits naturally low (~5.8cm above eyes) with iconic diagonal asymmetric sweep across -X forehead/cheek
    - Right-viewer side (+X) sweeps gracefully over temple and tucks cleanly BEHIND ear.L so her ear peeks out
    - Explicit smooth inner+outer double-walled mesh (ZERO Solidify modifier -> ZERO spikes or miter balloons!)
    """
    head_c = Vector(lm["head"])
    head_top = Vector(lm["head_top"])
    eye_l = Vector(lm["eye.L"])
    ear_l = Vector(lm["ear.L"])
    mouth_c = Vector(lm["mouth_center"])

    head_v = v_body[v_body[:, 2] > head_c.z - 0.10]
    cx = 0.0
    cy = float(0.5 * (head_v[:, 1].min() + head_v[:, 1].max())) + 0.010
    cz = float(eye_l.z + 0.014)
    rx = float(0.5 * (head_v[:, 0].max() - head_v[:, 0].min())) * 0.96
    ry_back = float(head_v[:, 1].max() - cy)
    ry_front = float(cy - head_v[:, 1].min()) * 0.96
    rz_top = float(head_top.z - cz)

    bob_hem_z = float(mouth_c.z - 0.048)
    part_x = 0.016  # asymmetric side part toward +X (viewer's right, exact match to reference-09.png!)

    # Smooth closed crown + chin-length bob curtain:
    # u runs around the head from -X front curtain (-18 deg) -> -90 (-X cheek) -> 180 (back) -> +90 (+X ear) -> +34 (+X temple)
    # v runs from crown part line (0.0) -> sleek inward-curved bob hem (1.0)
    n_u = 88
    n_v = 30

    # Sweep continuously around the head starting from the +X part apex on forehead (+14 deg) -> -X curtain -> back -> +X ear tuck (+46 deg)
    # Near the crown (v < 0.22), both front edges converge seamlessly to the exact part line at +14 deg (ZERO top gap!)
    ang_start = -26.0
    ang_end = -360.0 + 48.0  # -312 deg = +48 deg

    outer_pts = np.zeros((n_u, n_v, 3), dtype=np.float32)

    for iu in range(n_u):
        u_frac = iu / (n_u - 1)
        deg = ang_start + (ang_end - ang_start) * u_frac
        deg_norm = ((deg + 180.0) % 360.0) - 180.0
        ang = math.radians(deg_norm)
        sin_a = math.sin(ang)
        cos_a = math.cos(ang)

        left_curtain = smoothstep(-95.0, -26.0, deg_norm) if deg_norm < 0 else 0.0
        right_temple = smoothstep(95.0, 48.0, deg_norm) if deg_norm > 0 else 0.0
        ear_tuck = 0.0
        if 42.0 <= deg_norm <= 116.0:
            ear_tuck = math.sin(math.pi * (deg_norm - 42.0) / 74.0) ** 0.72

        macro = 0.0018 * math.sin(u_frac * 2 * math.pi * 7.0) + 0.0010 * math.cos(u_frac * 2 * math.pi * 13.0)

        # Part-line crease running front-to-back along top crown at x = +0.016
        part_y = cy - cos_a * (ry_front * 0.56 if cos_a > 0 else ry_back * 0.44)
        part_z = cz + rz_top + 0.022 + 0.004 * max(0.0, cos_a)
        root_x = part_x * (0.25 + 0.75 * max(0.0, cos_a))

        for iv in range(n_v):
            v = iv / (n_v - 1)

            crown_dome = 0.013 * math.sin(min(1.0, v / 0.34) * math.pi)
            if v < 0.34:
                tv = v / 0.34
                z_start = part_z + crown_dome * 0.80
                z_mid = cz + rz_top * 0.38
                pz = z_start * (1.0 - tv * tv) + z_mid * (tv * tv) + 0.006 * math.sin(tv * math.pi)
            else:
                dv = (v - 0.34) / 0.66
                z_mid = cz + rz_top * 0.38
                z_hem = bob_hem_z + 0.012 * smoothstep(0.0, -0.85, cos_a)
                pz = z_mid * (1.0 - dv) + z_hem * dv

            rad_t = smoothstep(0.0, 0.32, v)
            dv_full = max(0.0, (v - 0.30) / 0.70)
            inward_curl = -0.021 * (dv_full ** 2.1)
            cheek_belly = 0.012 * math.sin(dv_full * math.pi * 0.85)
            clearance = 0.019 + macro + cheek_belly + inward_curl + 0.006 * left_curtain * math.sin(v * math.pi * 0.85)

            r_x = rx + clearance
            r_y = (ry_front if cos_a > 0 else ry_back) + clearance * 0.90

            # Smooth continuous diagonal bang convergence at the +14 deg forehead part apex (ZERO kinks, ZERO gap!)
            part_deg = +14.0
            part_pull = (1.0 - smoothstep(0.04, 0.44, v)) ** 1.35
            diag_shift_deg = 0.0
            if left_curtain > 0.0:
                diag_shift_deg = (part_deg - deg_norm) * left_curtain * part_pull * 0.92
            elif right_temple > 0.0:
                diag_shift_deg = (part_deg - deg_norm) * right_temple * part_pull * 0.92

            ang_eff = math.radians(deg_norm + diag_shift_deg)
            px_p = cx + math.sin(ang_eff) * r_x
            py_p = cy - math.cos(ang_eff) * r_y

            px = root_x * (1.0 - rad_t) + px_p * rad_t
            py = part_y * (1.0 - rad_t) + py_p * rad_t

            # Smooth ear tuck behind +X left ear (so ear.L peeks out cleanly!)
            if ear_tuck > 0.0:
                ear_zone = math.exp(-((pz - ear_l.z) / 0.056) ** 2)
                tuck_y = ear_l.y + 0.022
                if py < tuck_y:
                    py = py * (1.0 - ear_tuck * ear_zone) + tuck_y * (ear_tuck * ear_zone)
                px -= 0.007 * ear_tuck * ear_zone

            outer_pts[iu, iv] = (px, py, pz)

    # Extra Laplacian smoothing for silky salon flow (zero local ripples or kinks!)
    for _ in range(6):
        sm = outer_pts.copy()
        sm[1:-1, 1:-1] = (
            0.50 * outer_pts[1:-1, 1:-1]
            + 0.125 * outer_pts[:-2, 1:-1]
            + 0.125 * outer_pts[2:, 1:-1]
            + 0.125 * outer_pts[1:-1, :-2]
            + 0.125 * outer_pts[1:-1, 2:]
        )
        # Also smooth the front-left and front-right edge curves along V so they drape fluidly!
        sm[0, 1:-1] = 0.50 * outer_pts[0, 1:-1] + 0.25 * outer_pts[0, :-2] + 0.25 * outer_pts[0, 2:]
        sm[-1, 1:-1] = 0.50 * outer_pts[-1, 1:-1] + 0.25 * outer_pts[-1, :-2] + 0.25 * outer_pts[-1, 2:]
        outer_pts = sm

    # Compute smooth inward offsets directly toward head axis (guaranteed spike-free!)
    inner_pts = np.empty_like(outer_pts)
    for iu in range(n_u):
        for iv in range(n_v):
            v = iv / (n_v - 1)
            p = outer_pts[iu, iv]
            # Smooth inward direction pointing toward skull center (cx, cy, cz)
            d = np.array([cx - p[0], cy - p[1], (cz - p[2]) * 0.55], dtype=np.float32)
            dn = float(np.linalg.norm(d))
            if dn > 1e-5:
                d /= dn
            # Plush thickness at crown/sides (11mm), tapering gracefully to 4mm at chic bob hem!
            thick = 0.011 * (1.0 - 0.62 * (v ** 2.2))
            inner_pts[iu, iv] = p + d * thick

    # Assemble clean closed double-walled BMesh!
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")

    vo = [[bm.verts.new(tuple(outer_pts[iu, iv])) for iv in range(n_v)] for iu in range(n_u)]
    vi = [[bm.verts.new(tuple(inner_pts[iu, iv])) for iv in range(n_v)] for iu in range(n_u)]

    # Outer surface faces
    for iu in range(n_u - 1):
        u0 = (iu / (n_u - 1)) * 4.5
        u1 = ((iu + 1) / (n_u - 1)) * 4.5
        for iv in range(n_v - 1):
            v0 = iv / (n_v - 1)
            v1 = (iv + 1) / (n_v - 1)
            f = bm.faces.new((vo[iu][iv], vo[iu + 1][iv], vo[iu + 1][iv + 1], vo[iu][iv + 1]))
            f.loops[0][uv_layer].uv = (u0, v0)
            f.loops[1][uv_layer].uv = (u1, v0)
            f.loops[2][uv_layer].uv = (u1, v1)
            f.loops[3][uv_layer].uv = (u0, v1)

    # Inner surface faces (reversed winding)
    for iu in range(n_u - 1):
        u0 = (iu / (n_u - 1)) * 4.5
        u1 = ((iu + 1) / (n_u - 1)) * 4.5
        for iv in range(n_v - 1):
            v0 = iv / (n_v - 1)
            v1 = (iv + 1) / (n_v - 1)
            f = bm.faces.new((vi[iu][iv], vi[iu][iv + 1], vi[iu + 1][iv + 1], vi[iu + 1][iv]))
            f.loops[0][uv_layer].uv = (u0, v0)
            f.loops[1][uv_layer].uv = (u0, v1)
            f.loops[2][uv_layer].uv = (u1, v1)
            f.loops[3][uv_layer].uv = (u1, v0)

    # Stitch bottom bob hem cleanly (iv = n_v - 1)
    for iu in range(n_u - 1):
        f = bm.faces.new((vo[iu][-1], vo[iu + 1][-1], vi[iu + 1][-1], vi[iu][-1]))
        for lp in f.loops:
            lp[uv_layer].uv = (0.5, 0.98)

    # Stitch top part-line seam cleanly (iv = 0)
    for iu in range(n_u - 1):
        f = bm.faces.new((vi[iu][0], vi[iu + 1][0], vo[iu + 1][0], vo[iu][0]))
        for lp in f.loops:
            lp[uv_layer].uv = (0.5, 0.02)

    # Stitch front-left curtain edge (iu = 0) and front-right edge (iu = n_u - 1)
    for iv in range(n_v - 1):
        v0 = iv / (n_v - 1)
        v1 = (iv + 1) / (n_v - 1)
        f1 = bm.faces.new((vi[0][iv], vo[0][iv], vo[0][iv + 1], vi[0][iv + 1]))
        for lp in f1.loops:
            lp[uv_layer].uv = (0.1, 0.5 * (v0 + v1))
        f2 = bm.faces.new((vo[-1][iv], vi[-1][iv], vi[-1][iv + 1], vo[-1][iv + 1]))
        for lp in f2.loops:
            lp[uv_layer].uv = (0.9, 0.5 * (v0 + v1))

    # Add a clean smooth closed inner crown cap under the part line so top view has zero slit!
    # Bridge opposite sides of the top oval (iu and n_u-1-iu) along iv=0 with smooth quads!
    half_u = n_u // 2
    for k in range(half_u - 1):
        i_a = k
        i_b = k + 1
        j_a = n_u - 1 - k
        j_b = n_u - 2 - k
        if i_b >= j_b:
            break
        f = bm.faces.new((vo[i_a][0], vo[j_a][0], vo[j_b][0], vo[i_b][0]))
        for lp in f.loops:
            lp[uv_layer].uv = (0.5, 0.03)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new("Doubao_Hair_Bob")
    bm.to_mesh(me)
    bm.free()
    me.materials.append(hair_mat)

    obj = bpy.data.objects.new("Doubao_Hair_Bob", me)
    bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)

    sub = obj.modifiers.new(name="Subsurf", type="SUBSURF")
    sub.levels = 1
    sub.render_levels = 1
    bpy.ops.object.modifier_apply(modifier="Subsurf")
    obj.select_set(False)
    set_smooth(obj)

    vg_h = obj.vertex_groups.new(name="Head")
    vg_n = obj.vertex_groups.new(name="Neck")
    for v in obj.data.vertices:
        if v.co.z < bob_hem_z + 0.055 and v.co.y > cy - 0.005:
            t_n = clamp01((bob_hem_z + 0.055 - v.co.z) / 0.055) * 0.22
            vg_h.add([v.index], 1.0 - t_n, "REPLACE")
            if t_n > 1e-4:
                vg_n.add([v.index], t_n, "REPLACE")
        else:
            vg_h.add([v.index], 1.0, "REPLACE")

    bind_to_armature(obj, arm)
    return [obj]


def build_cardigan_details(
    cardigan_obj: bpy.types.Object,
    boundary_loops: list[list[Vector]],
    rib_mat: bpy.types.Material,
    button_mat: bpy.types.Material,
    lm: dict,
    arm: bpy.types.Object,
) -> list[bpy.types.Object]:
    """Build flush ribbed crew-neck collar directly along cardigan neckline boundary, center placket, and 5 silver buttons."""
    objs = []
    cv = np.array([tuple(v.co) for v in cardigan_obj.data.vertices], dtype=np.float32)

    def front_y_at(z: float) -> float:
        m = (np.abs(cv[:, 0]) < 0.024) & (np.abs(cv[:, 2] - z) < 0.018)
        if np.any(m):
            return float(cv[m, 1].min())
        return -0.15

    # Identify neckline boundary loop (highest average Z among loops near center X)
    neck_loop = None
    best_z = -1e9
    for lp in boundary_loops:
        arr = np.array([tuple(p) for p in lp])
        if abs(arr[:, 0].mean()) < 0.08 and arr[:, 2].mean() > best_z and arr[:, 2].mean() > 1.25:
            best_z = float(arr[:, 2].mean())
            neck_loop = lp

    # Sweep sleek ribbed trim ring FLUSH around the exact neckline loop!
    if neck_loop and len(neck_loop) >= 8:
        n_c = len(neck_loop)
        pts = [p.copy() for p in neck_loop]
        for _ in range(10):
            pts = [(pts[(i - 1) % n_c] + 2.0 * pts[i] + pts[(i + 1) % n_c]) * 0.25 for i in range(n_c)]
        neck_center = sum(pts, Vector((0, 0, 0))) / n_c

        bm_c = bmesh.new()
        rings = []
        for i in range(n_c):
            p = pts[i]
            rad = Vector((p.x - neck_center.x, p.y - neck_center.y, 0.0))
            if rad.length > 1e-5:
                rad.normalize()
            else:
                rad = Vector((0.0, -1.0, 0.0))
            up = Vector((0.0, 0.0, 1.0))
            # Soft rounded tubular crew-neck binding (6-point profile, zero sharp corners!)
            prof = [
                (0.0050, 0.000),
                (0.0040, 0.0038),
                (0.0005, 0.0045),
                (-0.0022, 0.0020),
                (-0.0022, -0.0028),
                (0.0022, -0.0042),
            ]
            r = [bm_c.verts.new(p + rad * pr + up * pu) for pr, pu in prof]
            rings.append(r)
        m_p = 6
        for i in range(n_c):
            inext = (i + 1) % n_c
            for k in range(m_p):
                bm_c.faces.new((rings[i][k], rings[i][(k + 1) % m_p], rings[inext][(k + 1) % m_p], rings[inext][k]))
        bmesh.ops.recalc_face_normals(bm_c, faces=bm_c.faces)
        me_c = bpy.data.meshes.new("Doubao_Cardigan_Collar")
        bm_c.to_mesh(me_c)
        bm_c.free()
        me_c.materials.append(rib_mat)
        obj_col = bpy.data.objects.new("Doubao_Cardigan_Collar", me_c)
        bpy.context.collection.objects.link(obj_col)
        set_smooth(obj_col)
        copy_nearest_weights(cardigan_obj, obj_col)
        bind_to_armature(obj_col, arm)
        objs.append(obj_col)

    # Center front placket & 5 silver buttons (weights copied smoothly from cardigan!)
    center_front = cv[(np.abs(cv[:, 0]) < 0.025) & (cv[:, 1] < -0.06)]
    z_top = float(center_front[:, 2].max())
    z_bot = float(center_front[:, 2].min())

    bm_p = bmesh.new()
    n_p = 28
    zs = np.linspace(z_bot + 0.006, z_top - 0.002, n_p)
    prev_r = None
    for z in zs:
        y = front_y_at(float(z)) - 0.0012
        hw = 0.0110
        r = [
            bm_p.verts.new((-hw, y + 0.0028, float(z))),
            bm_p.verts.new((-hw, y - 0.0018, float(z))),
            bm_p.verts.new((+hw, y - 0.0018, float(z))),
            bm_p.verts.new((+hw, y + 0.0028, float(z))),
        ]
        if prev_r is not None:
            for k in range(4):
                bm_p.faces.new((prev_r[k], prev_r[(k + 1) % 4], r[(k + 1) % 4], r[k]))
        prev_r = r
    bmesh.ops.recalc_face_normals(bm_p, faces=bm_p.faces)
    me_p = bpy.data.meshes.new("Doubao_Cardigan_Placket")
    bm_p.to_mesh(me_p)
    bm_p.free()
    me_p.materials.append(rib_mat)
    obj_pl = bpy.data.objects.new("Doubao_Cardigan_Placket", me_p)
    bpy.context.collection.objects.link(obj_pl)
    set_smooth(obj_pl)
    copy_nearest_weights(cardigan_obj, obj_pl)
    bind_to_armature(obj_pl, arm)
    objs.append(obj_pl)

    # 5 Silver Pearl-Metallic Buttons (weights copied from cardigan vertex directly behind each button!)
    btn_zs = np.linspace(z_top - 0.016, z_bot + 0.060, 5)
    for bi, bz in enumerate(btn_zs):
        by = front_y_at(float(bz)) - 0.0044
        bm_b = bmesh.new()
        bmesh.ops.create_uvsphere(bm_b, u_segments=16, v_segments=10, radius=0.0068)
        for v in bm_b.verts:
            v.co.y *= 0.42
            v.co += Vector((0.0, by, float(bz)))
        me_b = bpy.data.meshes.new(f"Doubao_Button_{bi}")
        bm_b.to_mesh(me_b)
        bm_b.free()
        me_b.materials.append(button_mat)
        ob = bpy.data.objects.new(f"Doubao_Button_{bi}", me_b)
        bpy.context.collection.objects.link(ob)
        set_smooth(ob)
        copy_nearest_weights(cardigan_obj, ob)
        bind_to_armature(ob, arm)
        objs.append(ob)

    return objs


def build_clean_shoes(
    v_body: np.ndarray,
    shoe_mat: bpy.types.Material,
    sole_mat: bpy.types.Material,
    arm: bpy.types.Object,
) -> list[bpy.types.Object]:
    objs = []
    for side, sgn in (("L", 1.0), ("R", -1.0)):
        fmask = (v_body[:, 2] < 0.088) & (v_body[:, 0] * sgn > 0.02)
        fv = v_body[fmask]
        x_min, x_max = float(fv[:, 0].min()), float(fv[:, 0].max())
        y_min, y_max = float(fv[:, 1].min()), float(fv[:, 1].max())
        cx = 0.5 * (x_min + x_max)
        rx = 0.5 * (x_max - x_min) + 0.007
        y_toe = y_min - 0.012
        y_heel = y_max + 0.008
        cy = 0.5 * (y_toe + y_heel)
        ry = 0.5 * (y_heel - y_toe)

        bm_u = bmesh.new()
        bmesh.ops.create_uvsphere(bm_u, u_segments=24, v_segments=16, radius=1.0)
        for v in bm_u.verts:
            ux, uy, uz = v.co.x, v.co.y, v.co.z
            taper = 0.80 if uy < 0 else 0.90
            x = cx + ux * rx * (taper + (1.0 - taper) * (1.0 - abs(uy)))
            y = cy + uy * ry
            h_top = 0.082 if uy > 0.15 else (0.046 + 0.036 * max(0.0, (uy + 0.85) / 1.0))
            z = (0.018 + (uz + 1.0) * 0.006) if uz < 0 else (0.024 + (uz ** 0.72) * (h_top - 0.024))
            v.co = Vector((x, y, z))
        bmesh.ops.recalc_face_normals(bm_u, faces=bm_u.faces)
        me_u = bpy.data.meshes.new(f"Doubao_ShoeUpper_{side}")
        bm_u.to_mesh(me_u)
        bm_u.free()
        me_u.materials.append(shoe_mat)
        ou = bpy.data.objects.new(f"Doubao_ShoeUpper_{side}", me_u)
        bpy.context.collection.objects.link(ou)
        set_smooth(ou)
        assign_rigid_weight(ou, f"Foot.{side}")
        bind_to_armature(ou, arm)
        objs.append(ou)

        bm_s = bmesh.new()
        bmesh.ops.create_cone(bm_s, cap_ends=True, cap_tris=False, segments=28, radius1=1.0, radius2=1.0, depth=1.0)
        for v in bm_s.verts:
            ux, uy, uz = v.co.x, v.co.y, v.co.z
            taper = 0.82 if uy < 0 else 0.92
            v.co.x = cx + ux * (rx + 0.0025) * (taper + (1.0 - taper) * (1.0 - abs(uy)))
            v.co.y = cy + uy * (ry + 0.003)
            v.co.z = 0.011 + uz * 0.022
        bmesh.ops.recalc_face_normals(bm_s, faces=bm_s.faces)
        me_s = bpy.data.meshes.new(f"Doubao_ShoeSole_{side}")
        bm_s.to_mesh(me_s)
        bm_s.free()
        me_s.materials.append(sole_mat)
        os_ = bpy.data.objects.new(f"Doubao_ShoeSole_{side}", me_s)
        bpy.context.collection.objects.link(os_)
        set_smooth(os_)
        assign_rigid_weight(os_, f"Foot.{side}")
        bind_to_armature(os_, arm)
        objs.append(os_)
    return objs


def apply_world_bone_rot(arm: bpy.types.Object, bone_name: str, euler_deg: tuple[float, float, float]):
    pb = arm.pose.bones[bone_name]
    q_world = Euler(tuple(math.radians(a) for a in euler_deg), "XYZ").to_quaternion()
    m_bone = (arm.matrix_world @ pb.bone.matrix_local).to_3x3().normalized()
    pb.rotation_mode = "QUATERNION"
    pb.rotation_quaternion = m_bone.inverted().to_quaternion() @ q_world @ m_bone.to_quaternion()


def setup_studio_and_render(arm: bpy.types.Object, body_obj: bpy.types.Object, lm: dict, out_dir: Path, blend_out: Path):
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.image_settings.file_format = "PNG"
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "AgX - Punchy"
    scene.view_settings.exposure = 0.12

    world = bpy.data.worlds.new("DoubaoStudioWorld")
    scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    bg = next(n for n in nt.nodes if n.type == "BACKGROUND")
    bg.inputs["Color"].default_value = (0.10, 0.13, 0.18, 1.0)
    bg.inputs["Strength"].default_value = 0.90

    bpy.ops.mesh.primitive_plane_add(size=14.0, location=(0.0, 0.0, 0.0))
    floor = bpy.context.active_object
    floor.name = "StudioFloor"
    floor.data.materials.append(make_pbr_mat("StudioFloorMat", color_hex=0x2B313C, roughness=0.72))

    def add_area(name, loc, rot_deg, energy, size, color):
        ld = bpy.data.lights.new(name, type="AREA")
        ld.shape = "DISK"
        ld.energy = energy
        ld.size = size
        ld.color = color
        lo = bpy.data.objects.new(name, ld)
        lo.location = loc
        lo.rotation_euler = tuple(math.radians(a) for a in rot_deg)
        bpy.context.collection.objects.link(lo)

    # Warm, flattering portrait lighting
    add_area("KeyLight", (1.5, -2.1, 2.2), (60, 0, 34), 220.0, 1.8, (1.0, 0.94, 0.88))
    add_area("FillLight", (-1.7, -1.7, 1.7), (70, 0, -45), 110.0, 2.2, (0.90, 0.94, 1.0))
    add_area("RimLight", (-0.5, 2.2, 2.3), (122, 0, -162), 165.0, 1.5, (0.96, 0.98, 1.0))

    cam_data = bpy.data.cameras.new("StudioCam")
    cam_obj = bpy.data.objects.new("StudioCam", cam_data)
    bpy.context.collection.objects.link(cam_obj)
    scene.camera = cam_obj

    def look_at(cam, loc, target, lens=65.0):
        cam.location = Vector(loc)
        cam.data.lens = lens
        direction = Vector(target) - Vector(loc)
        cam.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()

    # 1. Relaxed standing pose
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode="POSE")
    for pb in arm.pose.bones:
        pb.rotation_mode = "QUATERNION"
        pb.rotation_quaternion = (1.0, 0.0, 0.0, 0.0)
    for side, sgn in (("L", 1.0), ("R", -1.0)):
        apply_world_bone_rot(arm, f"UpperArm.{side}", (0.0, sgn * 68.0, 0.0))
        apply_world_bone_rot(arm, f"LowerArm.{side}", (0.0, 0.0, -sgn * 14.0))
    bpy.ops.object.mode_set(mode="OBJECT")
    bpy.context.view_layer.update()

    # Save editable studio .blend in standing pose
    bpy.ops.wm.save_as_mainfile(filepath=str(blend_out))

    eye_z = HEAD_1TO1_EYE_Z
    views = [
        ("09-front.png", (0.0, -3.15, 0.98), (0.0, -0.05, 0.90), 62.0, 960, 1120),
        ("09-34.png", (1.35, -2.85, 1.04), (0.0, -0.05, 0.90), 62.0, 960, 1120),
        ("09-side.png", (3.15, -0.05, 0.98), (0.0, -0.05, 0.90), 62.0, 960, 1120),
        ("09-back.png", (0.0, 3.15, 0.98), (0.0, -0.05, 0.90), 62.0, 960, 1120),
        ("09-face.png", (0.0, -1.16, eye_z + 0.015), (0.0, -0.06, eye_z + 0.008), 96.0, 960, 960),
        ("09-face-34.png", (0.42, -1.08, eye_z + 0.025), (0.0, -0.06, eye_z + 0.008), 96.0, 960, 960),
    ]
    for fname, loc, tgt, lens, rx, ry in views:
        scene.render.resolution_x = rx
        scene.render.resolution_y = ry
        look_at(cam_obj, loc, tgt, lens)
        scene.render.filepath = str(out_dir / fname)
        bpy.ops.render.render(write_still=True)

    # 2. EXACT in-game poseHqHumanRiding (verbatim from src/game/HqAssets.ts:2686-2762!) + Grip.L/R = 1.0!
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode="POSE")
    for pb in arm.pose.bones:
        pb.rotation_mode = "XYZ"
        pb.rotation_euler = (0.0, 0.0, 0.0)

    def set_game_delta(bone_name: str, rx: float, ry: float, rz: float):
        # Match Three.js THREE.Euler(rx, ry, rz, 'XYZ') = Rx @ Ry @ Rz!
        pb = arm.pose.bones[bone_name]
        m = Matrix.Rotation(rx, 3, "X") @ Matrix.Rotation(ry, 3, "Y") @ Matrix.Rotation(rz, 3, "Z")
        pb.rotation_mode = "QUATERNION"
        pb.rotation_quaternion = m.to_quaternion()

    tuck = 0.25
    set_game_delta("Abdomen", 0.0, 0.0, 0.0)
    set_game_delta("Torso", 0.34 + tuck * 0.25, 0.0, 0.0)
    set_game_delta("Chest", 0.16 + tuck * 0.15, 0.0, 0.0)
    set_game_delta("Neck", 0.0, 0.0, 0.0)
    set_game_delta("Head", -(0.38 + tuck * 0.28), 0.0, 0.0)
    set_game_delta("UpperLeg.L", -0.34, 0.0, 0.76)
    set_game_delta("LowerLeg.L", 1.18, 0.0, 0.0)
    set_game_delta("Foot.L", 0.0, 0.0, 0.0)
    set_game_delta("UpperLeg.R", -0.34, 0.0, -0.76)
    set_game_delta("LowerLeg.R", 1.18, 0.0, 0.0)
    set_game_delta("Foot.R", 0.0, 0.0, 0.0)
    set_game_delta("UpperArm.L", -0.96, -0.14, -0.78)
    set_game_delta("LowerArm.L", 0.0, 0.0, -0.28)
    set_game_delta("UpperArm.R", -0.96, 0.14, 0.78)
    set_game_delta("LowerArm.R", 0.0, 0.0, 0.28)
    set_game_delta("Hand.L", 0.0, 0.0, 0.0)
    set_game_delta("Hand.R", 0.0, 0.0, 0.0)
    bpy.ops.object.mode_set(mode="OBJECT")
    if body_obj.data.shape_keys:
        body_obj.data.shape_keys.key_blocks["Grip.L"].value = 1.0
        body_obj.data.shape_keys.key_blocks["Grip.R"].value = 1.0
    bpy.context.view_layer.update()

    # Render clean riding pose (3/4 and true side profile!)
    scene.render.resolution_x = 960
    scene.render.resolution_y = 960
    look_at(cam_obj, (1.85, -1.95, 1.18), (0.0, -0.22, 0.92), 55.0)
    scene.render.filepath = str(out_dir / "09-riding.png")
    bpy.ops.render.render(write_still=True)

    look_at(cam_obj, (2.70, -0.22, 1.02), (0.0, -0.22, 0.92), 55.0)
    scene.render.filepath = str(out_dir / "09-riding-side.png")
    bpy.ops.render.render(write_still=True)


def main():
    args = parse_args()
    args.out_dir.mkdir(parents=True, exist_ok=True)

    data = np.load(args.anny_dir / "doubao_anny.npz", allow_pickle=True)
    lm = json.loads((args.anny_dir / "doubao_landmarks.json").read_text(encoding="utf-8"))

    v_tpose = data["vertices_tpose"]
    v_grip_l = data["vertices_grip_l"]
    v_grip_r = data["vertices_grip_r"]
    faces = data["faces"]
    uvs = data["uvs"]
    face_uvs = data["face_uvs"]
    comp_labels = data["comp_labels"]
    weights_21 = data["weights_21"]
    bone_names = [str(x) for x in data["bone_names_21"].tolist()]

    bpy.ops.wm.open_mainfile(filepath=str(args.rig_blend), load_ui=False)
    arm = next(o for o in bpy.data.objects if o.type == "ARMATURE")
    for o in list(bpy.data.objects):
        if o.type == "MESH":
            bpy.data.objects.remove(o, do_unlink=True)

    body_comp = int(lm["body_comp"])
    body_face_idx = np.where(np.all(comp_labels[faces] == body_comp, axis=1))[0]
    body_faces = faces[body_face_idx]
    body_fuvs = face_uvs[body_face_idx]

    tmp_me = bpy.data.meshes.new("_tmp_nrm")
    tmp_me.from_pydata(v_tpose.tolist(), [], body_faces.tolist())
    tmp_me.update()
    v_normals = np.array([tuple(v.normal) for v in tmp_me.vertices], dtype=np.float32)
    bpy.data.meshes.remove(tmp_me)

    tex = lm["textures"]
    # Match Anny visible hands/clavicles skin tone seamlessly to 1:1 Doubao face (#F9DBC7)
    mat_skin = make_pbr_mat(
        "Doubao_Body_SkinMat",
        color_hex=0xF9DBC7,
        roughness=0.55,
        specular=0.38,
        subsurface=0.16,
    )
    mat_cardigan = make_pbr_mat(
        "Doubao_Cardigan_Knit",
        albedo_path=tex["knit_albedo"],
        normal_path=tex["knit_normal"],
        normal_strength=0.28,
        roughness=0.82,
        specular=0.25,
        uv_scale=(2.2, 2.2),
    )
    mat_rib = make_pbr_mat("Doubao_Cardigan_Rib", color_hex=0x1F2228, roughness=0.84, specular=0.24)
    mat_button = make_pbr_mat("Doubao_Button_SilverMetal", color_hex=0xDDE3EC, roughness=0.18, metallic=0.82, coat=0.45)
    mat_trousers = make_pbr_mat("Doubao_Trousers_Fabric", color_hex=0x2B313E, roughness=0.80, specular=0.26)
    mat_shoe = make_pbr_mat("Doubao_Shoe_Leather", color_hex=0x22252D, roughness=0.35, coat=0.22)
    mat_sole = make_pbr_mat("Doubao_Shoe_Sole", color_hex=0xECEEF2, roughness=0.68)

    neck_c = np.array(lm["neck"], dtype=np.float32)
    hips_c = np.array(lm["hips"], dtype=np.float32)
    wrist_x = abs(float(lm["wrist.L"][0]))
    f_centers = v_tpose[body_faces].mean(axis=1)

    # Clean crew-neck opening around neck base ONLY (keeps ALL shoulder caps 100% covered!)
    neck_dx = f_centers[:, 0] / 0.082
    neck_dy = (f_centers[:, 1] - (neck_c[1] - 0.022)) / 0.086
    in_neck_hole = (f_centers[:, 2] > neck_c[2] - 0.072) & ((neck_dx ** 2 + neck_dy ** 2) < 1.0)
    above_neck = f_centers[:, 2] > neck_c[2] + 0.025

    card_hem_z = float(hips_c[2] - 0.024)
    sleeve_end_x = float(wrist_x - 0.024)
    on_torso = (f_centers[:, 2] >= card_hem_z) & (~in_neck_hole) & (~above_neck) & (np.abs(f_centers[:, 0]) < 0.24)
    on_sleeves = (f_centers[:, 2] >= 1.18) & (np.abs(f_centers[:, 0]) >= 0.12) & (np.abs(f_centers[:, 0]) <= sleeve_end_x)
    cardigan_mask = on_torso | on_sleeves

    ankle_hem_z = 0.076
    trousers_mask = (f_centers[:, 2] >= ankle_hem_z) & (f_centers[:, 2] <= hips_c[2] + 0.055) & (np.abs(f_centers[:, 0]) < 0.26)
    in_shoes = f_centers[:, 2] < 0.068

    hidden_torso = (f_centers[:, 2] >= hips_c[2] - 0.005) & (f_centers[:, 2] <= neck_c[2] - 0.10) & (np.abs(f_centers[:, 0]) < 0.15)
    hidden_arms = (f_centers[:, 2] >= 1.25) & (np.abs(f_centers[:, 0]) >= 0.20) & (np.abs(f_centers[:, 0]) <= sleeve_end_x - 0.035)
    hidden_legs = (f_centers[:, 2] >= 0.11) & (f_centers[:, 2] <= hips_c[2] + 0.02) & (np.abs(f_centers[:, 0]) < 0.24)
    # Keep Anny's ENTIRE seamless clavicles + cylindrical neck cleanly up into Doubao_Head_1to1 (ZERO throat seam!).
    # Tuck any protruding Anny jaw vertices (z > 1.425) smoothly into the cylindrical neck column!
    v_tpose_body = v_tpose.copy()
    v_grip_l_body = v_grip_l.copy()
    v_grip_r_body = v_grip_r.copy()
    neck_axis_y = -0.046
    for vi_n in range(len(v_tpose_body)):
        pz = float(v_tpose_body[vi_n, 2])
        if 1.418 < pz <= 1.495:
            t_tuck = clamp01((pz - 1.418) / 0.040)
            dx = float(v_tpose_body[vi_n, 0])
            dy = float(v_tpose_body[vi_n, 1]) - neck_axis_y
            rad = math.hypot(dx, dy)
            max_r = 0.042 - 0.004 * t_tuck
            if rad > max_r:
                s_r = 1.0 - t_tuck * (1.0 - max_r / rad)
                nx = dx * s_r
                ny = neck_axis_y + dy * s_r
                v_tpose_body[vi_n, 0] = nx
                v_tpose_body[vi_n, 1] = ny
                v_grip_l_body[vi_n, 0] = nx
                v_grip_l_body[vi_n, 1] = ny
                v_grip_r_body[vi_n, 0] = nx
                v_grip_r_body[vi_n, 1] = ny

    in_old_head = f_centers[:, 2] > 1.482
    keep_skin_mask = ~(hidden_torso | hidden_arms | hidden_legs | in_shoes | in_old_head)

    # 1. Seamless Anny body + face + hands with Grip.L/R
    body_obj, _ = build_anny_body_mesh(
        "Doubao_Body",
        v_tpose_body,
        v_grip_l_body,
        v_grip_r_body,
        body_faces,
        uvs,
        body_fuvs,
        weights_21,
        bone_names,
        keep_skin_mask,
        mat_skin,
        arm,
    )

    # 2. Cardigan with razor-clean hems & sleeve cuffs
    def cardigan_offset(p: np.ndarray):
        if abs(p[0]) > 0.19:
            return 0.0085, np.array([0.0, 0.0, 0.0], dtype=np.float32)
        t_waist = clamp01((1.24 - float(p[2])) / 0.36)
        return 0.0075 + 0.0085 * t_waist, np.array([0.0, 0.0, 0.0], dtype=np.float32)

    def snap_cardigan_boundary(v):
        if v.co.z < card_hem_z + 0.025 and abs(v.co.x) < 0.24:
            v.co.z = card_hem_z
        elif abs(v.co.x) > sleeve_end_x - 0.028:
            v.co.x = math.copysign(sleeve_end_x, v.co.x)

    cardigan_obj, card_loops = build_fitted_garment_from_body(
        "Doubao_Cardigan",
        v_tpose,
        v_normals,
        body_faces,
        weights_21,
        bone_names,
        cardigan_mask,
        cardigan_offset,
        mat_cardigan,
        arm,
        smooth_iters=6,
        smooth_factor=0.38,
        boundary_snap_fn=snap_cardigan_boundary,
        solidify_thickness=0.0038,
        uv_scale=2.4,
        return_boundary_loops=True,
    )

    # 3. Tailored Slim Trousers with razor-clean horizontal ankle hems
    def trousers_offset(p: np.ndarray):
        t_leg = clamp01((0.90 - float(p[2])) / 0.78)
        off = 0.0055 + 0.0075 * math.sin(t_leg * math.pi * 0.75) + 0.004 * t_leg
        return off, np.array([0.0, 0.0, 0.0], dtype=np.float32)

    def snap_trouser_boundary(v):
        if v.co.z < ankle_hem_z + 0.025:
            v.co.z = ankle_hem_z

    build_fitted_garment_from_body(
        "Doubao_Trousers",
        v_tpose,
        v_normals,
        body_faces,
        weights_21,
        bone_names,
        trousers_mask,
        trousers_offset,
        mat_trousers,
        arm,
        smooth_iters=5,
        smooth_factor=0.38,
        boundary_snap_fn=snap_trouser_boundary,
        solidify_thickness=0.0032,
        uv_scale=2.2,
    )

    # 4. Flush collar trim, button placket & 5 metallic silver buttons
    build_cardigan_details(cardigan_obj, card_loops, mat_rib, mat_button, lm, arm)

    # 5. Clean minimalist shoes
    build_clean_shoes(v_tpose, mat_shoe, mat_sole, arm)

    # 6. 1:1 Reference-Matched Big-Eyed Short-Face Doubao Head, Eyes, Lashes, Brows, Ears & Bob Hair!
    tex_1to1 = generate_doubao_1to1_textures(args.anny_dir)
    build_doubao_1to1_head_and_hair(
        lm,
        tex_1to1,
        make_pbr_mat,
        set_smooth,
        assign_rigid_weight,
        bind_to_armature,
        arm,
    )

    # Export game-ready rest-pose GLB (zero WebP errors!)
    glb_path = args.out_dir / "avatar_9.glb"
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.export_scene.gltf(
        filepath=str(glb_path),
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_skins=True,
        export_morph=True,
        export_morph_normal=False,
        export_animations=False,
        export_image_format="WEBP",
        export_image_quality=90,
    )
    print(f"EXPORTED GLB: {glb_path} ({glb_path.stat().st_size / 1024:.1f} KB)")

    setup_studio_and_render(arm, body_obj, lm, args.out_dir, args.out_dir / "avatar_9.blend")
    print("DONE v2! All renders saved to", args.out_dir)


if __name__ == "__main__":
    main()
