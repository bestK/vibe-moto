"""Production-grade Blender 5.3+ character rebuild pipeline for Vibe Moto riders 0–9 (and 11).

Uses:
  - Frozen 21-bone CharacterArmature + Grip.L/Grip.R sculpted hands (zero rig drift).
  - Seamless Voxel-Remeshed + Smoothed organic bodies & garment shells (zero hip ledges / shoulder pops).
  - MIT ICT-FaceKit parametric human heads (with ARKit expressions, real eyeballs, teeth, lashes)
    for realistic human characters (03 良子, 05 范小勤, 11 马大帅).
  - Packed NumPy procedural UV textures (realistic irises, tabby fur, wood grain, skin/blush).
  - Quality-gated front / side / back / overview / face close-up renders + editable .blend export.

Usage:
  blender -b --factory-startup -t 6 --python-exit-code 1 --python scripts/rebuild_riders.py -- \\
    --only 0,1,2,3,4,5,6,7,8,9,11 --template <rig.blend> --out-dir <glbs> --source-dir <blends> --render-dir <pngs>
"""

from __future__ import annotations

import argparse
import math
import sys
from pathlib import Path

import bmesh
import bpy
import numpy as np
from mathutils import Euler, Matrix, Quaternion, Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
from refine_bike_and_avatars import (
    OrganicAvatarBuilder,
    apply_modifiers_to_mesh,
    clamp01,
    hex_lin,
    hex_rgb_lin,
    make_mat,
    make_vcol_mat,
    mix_rgb,
    set_smooth_all,
    smoothstep,
)

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_RIG = ROOT / "art" / "avatars" / "rider-rig.blend"
DEFAULT_ICT_DIR = Path("/tmp/rider-refs/ICT-FaceKit/FaceXModel")


def srgb_to_lin_np(arr: np.ndarray) -> np.ndarray:
    return np.where(arr <= 0.04045, arr / 12.92, ((arr + 0.055) / 1.055) ** 2.4)


def hex_to_srgb(h: int) -> tuple[float, float, float]:
    return (((h >> 16) & 255) / 255.0, ((h >> 8) & 255) / 255.0, (h & 255) / 255.0)


def make_packed_image_mat(
    name: str,
    rgba_srgb: np.ndarray,
    *,
    roughness: float = 0.56,
    metal: float = 0.0,
    coat: float = 0.0,
    specular: float = 0.45,
) -> bpy.types.Material:
    """Create a Principled BSDF material backed by a packed PNG image (H x W x 4 float32 sRGB 0..1)."""
    h, w = rgba_srgb.shape[:2]
    img = bpy.data.images.new(name + "_Tex", width=w, height=h, alpha=True)
    # Blender image pixels are bottom-to-top flat RGBA
    flipped = np.flipud(rgba_srgb).astype(np.float32)
    if flipped.shape[2] == 3:
        alpha = np.ones((h, w, 1), dtype=np.float32)
        flipped = np.concatenate([flipped, alpha], axis=2)
    import tempfile
    img.pixels.foreach_set(flipped.ravel())
    img.colorspace_settings.name = "sRGB"
    img.update()
    with tempfile.NamedTemporaryFile(suffix=".png", delete=False) as tf:
        tmp_png = Path(tf.name)
    img.filepath_raw = str(tmp_png)
    img.file_format = "PNG"
    img.save()
    img.pack()
    try:
        tmp_png.unlink()
    except OSError:
        pass

    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = img
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Metallic"].default_value = metal
    bsdf.inputs["Roughness"].default_value = roughness
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = specular
    return mat


def make_iris_texture_mat(
    name: str,
    iris_hex: int = 0x3A2112,
    outer_hex: int = 0x160C06,
    pupil_r: float = 0.24,
    iris_r: float = 0.46,
    size: int = 256,
    glossy: bool = True,
) -> bpy.types.Material:
    """Create a realistic radial eye/iris UV texture (UV center at 0.5, 0.5)."""
    yy, xx = np.mgrid[0:size, 0:size].astype(np.float32) / (size - 1)
    dx = xx - 0.5
    dy = yy - 0.5
    rr = np.sqrt(dx * dx + dy * dy)
    ang = np.arctan2(dy, dx)

    sclera = np.array([0.96, 0.94, 0.92], dtype=np.float32)
    iris_c = np.array(hex_to_srgb(iris_hex), dtype=np.float32)
    outer_c = np.array(hex_to_srgb(outer_hex), dtype=np.float32)
    pupil_c = np.array([0.03, 0.025, 0.025], dtype=np.float32)

    # Radial iris fibers
    fibers = 0.88 + 0.16 * np.sin(ang * 28.0) * np.cos(ang * 11.0 + rr * 18.0)
    ring_t = np.clip((rr - pupil_r) / max(1e-4, iris_r - pupil_r), 0.0, 1.0)
    limbal = np.clip((rr - (iris_r - 0.07)) / 0.07, 0.0, 1.0)
    iris_rgb = iris_c * fibers[..., None] * (1.0 - 0.55 * limbal[..., None]) + outer_c * (0.55 * limbal[..., None])
    # Warm inner glow around pupil
    iris_rgb = np.clip(iris_rgb * (1.18 - 0.25 * ring_t[..., None]), 0.0, 1.0)

    img = np.zeros((size, size, 4), dtype=np.float32)
    img[..., 3] = 1.0
    m_iris = 1.0 - np.clip((rr - iris_r) / 0.025, 0.0, 1.0)
    m_pupil = 1.0 - np.clip((rr - pupil_r) / 0.02, 0.0, 1.0)

    rgb = sclera * (1.0 - m_iris[..., None]) + iris_rgb * m_iris[..., None]
    rgb = rgb * (1.0 - m_pupil[..., None]) + pupil_c * m_pupil[..., None]

    # Subtle glossy catchlights
    if glossy:
        hl1 = np.exp(-(((dx + 0.13) / 0.075) ** 2 + ((dy + 0.13) / 0.075) ** 2))
        hl2 = 0.55 * np.exp(-(((dx - 0.12) / 0.045) ** 2 + ((dy - 0.14) / 0.045) ** 2))
        rgb = np.clip(rgb + (hl1 + hl2)[..., None] * 0.92, 0.0, 1.0)

    img[..., :3] = rgb
    return make_packed_image_mat(name, img, roughness=0.08 if glossy else 0.22, coat=0.85 if glossy else 0.3)


def interpolate(rows, subdivisions=4, transition=None):
    for i, (a, b) in enumerate(zip(rows, rows[1:])):
        before, after = rows[max(0, i - 1)], rows[min(i + 2, len(rows) - 1)]
        for k in range(subdivisions):
            t = k / subdivisions
            t2, t3 = t * t, t * t * t
            row = tuple(
                0.5 * (
                    2 * y
                    + (z - x) * t
                    + (2 * x - 5 * y + 4 * z - w) * t2
                    + (-x + 3 * y - 3 * z + w) * t3
                )
                for x, y, z, w in zip(before, a, b, after)
            )
            yield transition(row, a, b, t) if transition is not None else row
    yield rows[-1]


def ring_faces(count, segments, caps=True):
    faces = [
        (i * segments + j, i * segments + (j + 1) % segments, (i + 1) * segments + (j + 1) % segments, (i + 1) * segments + j)
        for i in range(count - 1)
        for j in range(segments)
    ]
    if caps:
        faces.extend((tuple(reversed(range(segments))), tuple(range((count - 1) * segments, count * segments))))
    return faces


def open_rig(template: Path) -> bpy.types.Object:
    if template.suffix == ".blend":
        bpy.ops.wm.open_mainfile(filepath=str(template), load_ui=False)
    else:
        bpy.ops.wm.read_factory_settings(use_empty=True)
        bpy.ops.import_scene.gltf(filepath=str(template))
    arm, = (o for o in bpy.context.scene.objects if o.type == "ARMATURE")
    chain = set()
    root = arm
    while root is not None:
        chain.add(root)
        root = root.parent
    for obj in list(bpy.context.scene.objects):
        if obj not in chain:
            bpy.data.objects.remove(obj, do_unlink=True)
    for material in list(bpy.data.materials):
        bpy.data.materials.remove(material)
    for pose_bone in arm.pose.bones:
        pose_bone.matrix_basis.identity()
    bpy.context.view_layer.update()
    return arm


def _read_obj_verts(path: Path) -> np.ndarray:
    verts = []
    with path.open("r", encoding="utf-8", errors="ignore") as f:
        for line in f:
            if line.startswith("v "):
                parts = line.split()
                verts.append((float(parts[1]), float(parts[2]), float(parts[3])))
    return np.asarray(verts, dtype=np.float32)


class VoxelVolume:
    """Collects overlapping primitive volumes into a single BMesh for seamless Voxel Remesh + Smooth."""

    def __init__(self):
        self.bm = bmesh.new()

    def _merge(self, tmp: bmesh.types.BMesh):
        bmesh.ops.recalc_face_normals(tmp, faces=tmp.faces)
        vmap = {}
        for v in tmp.verts:
            vmap[v.index] = self.bm.verts.new(v.co)
        self.bm.verts.ensure_lookup_table()
        for f in tmp.faces:
            try:
                self.bm.faces.new([vmap[v.index] for v in f.verts])
            except ValueError:
                pass
        tmp.free()

    def sphere(self, center, radii, *, rot=(0, 0, 0), segs=24, rings=16, deform=None):
        tmp = bmesh.new()
        bmesh.ops.create_uvsphere(tmp, u_segments=segs, v_segments=rings, radius=1.0)
        rx, ry, rz = radii if isinstance(radii, (tuple, list)) else (radii, radii, radii)
        m = Matrix.Translation(Vector(center)) @ Euler(rot, "XYZ").to_matrix().to_4x4() @ Matrix.Diagonal((rx, ry, rz, 1.0))
        bmesh.ops.transform(tmp, matrix=m, verts=tmp.verts)
        if deform is not None:
            for v in tmp.verts:
                v.co = Vector(deform(v.co))
        self._merge(tmp)

    def loft(self, rows, *, segs=32, subdivisions=3, shape=None, cap_domes=True):
        """rows: list of (z, rx, ry, yoff) or (z, rx, ry, yoff, xoff)."""
        norm_rows = [tuple(r) if len(r) == 5 else (*r, 0.0) for r in rows]
        if subdivisions > 1 and len(norm_rows) >= 2:
            norm_rows = list(interpolate(norm_rows, subdivisions=subdivisions, transition=lambda p, a, b, t: (a[0] + (b[0] - a[0]) * t, *p[1:])))
        tmp = bmesh.new()
        rings = []
        for z, rx, ry, yo, xo in norm_rows:
            ring = []
            for k in range(segs):
                a = math.tau * k / segs
                p = Vector((xo + max(rx, 0.002) * math.cos(a), yo + max(ry, 0.002) * math.sin(a), z))
                if shape is not None:
                    p = Vector(shape(a, p))
                ring.append(tmp.verts.new(p))
            rings.append(ring)
        for i in range(len(rings) - 1):
            r0, r1 = rings[i], rings[i + 1]
            for k in range(segs):
                k2 = (k + 1) % segs
                tmp.faces.new((r0[k], r0[k2], r1[k2], r1[k]))
        if cap_domes:
            z0, _, _, y0, x0 = norm_rows[0]
            z1, _, _, y1, x1 = norm_rows[-1]
            vb = tmp.verts.new((x0, y0, z0 - 0.015))
            vt = tmp.verts.new((x1, y1, z1 + 0.015))
            for k in range(segs):
                k2 = (k + 1) % segs
                tmp.faces.new((rings[0][k2], rings[0][k], vb))
                tmp.faces.new((rings[-1][k], rings[-1][k2], vt))
        else:
            tmp.faces.new(list(reversed(rings[0])))
            tmp.faces.new(rings[-1])
        self._merge(tmp)

    def tube(self, points, radii, *, segs=20, flat_z=1.0, cap_spheres=True):
        pts = [Vector(p) for p in points]
        if isinstance(radii, (int, float)):
            rads = [float(radii)] * len(pts)
        else:
            rads = [float(r) for r in radii]
        tmp = bmesh.new()
        rings = []
        tang0 = (pts[1] - pts[0]).normalized()
        ref = Vector((1, 0, 0)) if abs(tang0.x) < 0.85 else Vector((0, 0, 1))
        u = tang0.cross(ref).normalized()
        for i, pt in enumerate(pts):
            if i == 0:
                tang = (pts[1] - pts[0]).normalized()
            elif i == len(pts) - 1:
                tang = (pts[-1] - pts[-2]).normalized()
            else:
                tang = (pts[i + 1] - pts[i - 1]).normalized()
            u = u - tang * u.dot(tang)
            if u.length < 1e-5:
                ref = Vector((1, 0, 0)) if abs(tang.x) < 0.85 else Vector((0, 0, 1))
                u = tang.cross(ref)
            u.normalize()
            v = tang.cross(u).normalized()
            r = rads[i]
            ring = []
            for k in range(segs):
                a = math.tau * k / segs
                d = (u * math.cos(a) + v * math.sin(a)) * r
                d.z *= flat_z
                ring.append(tmp.verts.new(pt + d))
            rings.append(ring)
        for i in range(len(rings) - 1):
            r0, r1 = rings[i], rings[i + 1]
            for k in range(segs):
                k2 = (k + 1) % segs
                tmp.faces.new((r0[k], r0[k2], r1[k2], r1[k]))
        tmp.faces.new(list(reversed(rings[0])))
        tmp.faces.new(rings[-1])
        self._merge(tmp)
        if cap_spheres:
            self.sphere(pts[0], (rads[0], rads[0], rads[0] * flat_z), segs=14, rings=10)
            self.sphere(pts[-1], (rads[-1], rads[-1], rads[-1] * flat_z), segs=14, rings=10)

    def add_arms(self, anc, r_sh=0.088, r_el=0.072, r_wr=0.052, flat_z=1.0, inset_x=0.10, z_drop=0.012, end_t=1.0):
        """Seamless upper-arm -> elbow -> wrist tubes fused smoothly into chest/torso."""
        for side in ("L", "R"):
            sgn = 1.0 if side == "L" else -1.0
            p_in = Vector((sgn * inset_x, anc[f"UpperArm.{side}"].y, anc[f"UpperArm.{side}"].z - z_drop))
            p_sh = anc[f"UpperArm.{side}"]
            p_el = anc[f"LowerArm.{side}"]
            p_ha = anc[f"Hand.{side}"]
            p_end = p_el.lerp(p_ha, end_t) if end_t < 1.0 else p_ha
            pts = [p_in, p_sh, p_sh.lerp(p_el, 0.5), p_el]
            rads = [r_sh * 1.08, r_sh, 0.52 * (r_sh + r_el), r_el]
            if end_t > 0.05:
                pts.extend([p_el.lerp(p_end, 0.52), p_end])
                r_end = r_el + (r_wr - r_el) * end_t
                rads.extend([0.50 * (r_el + r_end), r_end])
            self.tube(pts, rads, segs=18, flat_z=flat_z)

    def add_legs(self, anc, r_hip=0.092, r_knee=0.076, r_ank=0.060, top_z=0.95, bot_z=0.06, pelvis_rx=0.175, pelvis_ry=0.125):
        """Seamless pelvis bridge + thighs + calves fused smoothly (ZERO square hip shelves!)."""
        # Smooth pelvis saddle bridging hips and upper legs
        self.sphere((0.0, -0.045, 0.90), (pelvis_rx, pelvis_ry, 0.115), segs=24, rings=16)
        for side in ("L", "R"):
            p_up = anc[f"UpperLeg.{side}"]
            p_kn = anc[f"LowerLeg.{side}"]
            p_ft = anc[f"Foot.{side}"]
            p_top = Vector((p_up.x * 0.92, p_up.y, top_z))
            p_bot = Vector((p_ft.x, p_ft.y, bot_z))
            pts = [p_top, p_up, p_up.lerp(p_kn, 0.5), p_kn, p_kn.lerp(p_bot, 0.52), p_bot]
            rads = [r_hip * 1.05, r_hip, 0.52 * (r_hip + r_knee), r_knee, 0.50 * (r_knee + r_ank), r_ank]
            self.tube(pts, rads, segs=18)


class Rider:
    """High-level character builder binding seamless organic volumes, garment shells, ICT heads, and Grip hands."""

    def __init__(self, arm: bpy.types.Object, ict_dir: Path = DEFAULT_ICT_DIR):
        self.arm = arm
        self.anc = {b.name: (arm.matrix_world @ b.head_local).copy() for b in arm.data.bones}
        self.inverse_arm = arm.matrix_world.inverted()
        self.ict_dir = ict_dir
        self.bound: list[bpy.types.Object] = []
        self.display: list[bpy.types.Object] = []
        self.grip: bpy.types.Object | None = None
        # Organic skinning parameters (tuned per character!)
        self.shoulder_rx = 0.21
        self.arm_r = 0.088
        self.hip_z = 0.86
        self.whole_head_blend = False
        self.studio_pose_fn = None

    def mat(self, name: str, rgb_int: int, *, roughness: float = 0.56, metal: float = 0.0, coat: float = 0.0, paint: bool = False):
        return (
            make_vcol_mat(name, roughness, coat)
            if paint
            else make_mat(name, rgb_int, metallic=metal, roughness=roughness, coat=coat)
        )

    def _dist_seg(self, p: Vector, a: Vector, b: Vector) -> tuple[float, float]:
        ab = b - a
        l2 = ab.length_squared
        if l2 < 1e-8:
            return (p - a).length, 0.0
        t = clamp01((p - a).dot(ab) / l2)
        return (p - (a + ab * t)).length, t

    def organic_weights(self, p: Vector, *, whole_head: bool | None = None) -> dict[str, float]:
        """Buttery-smooth continuous capsule-distance skinning matching OrganicAvatarBuilder."""
        if whole_head is None:
            whole_head = self.whole_head_blend
        x, y, z = p.x, p.y, p.z
        # Spine chain
        spine_z = [
            (0.84, "Hips"),
            (0.96, "Abdomen"),
            (1.12, "Torso"),
            (1.32, "Chest"),
            (1.45, "Neck"),
            (1.52, "Head"),
        ]
        spine_w: dict[str, float] = {}
        if z <= spine_z[0][0]:
            spine_w["Hips"] = 1.0
        elif z >= spine_z[-1][0]:
            spine_w["Head"] = 1.0
        else:
            for (z0, b0), (z1, b1) in zip(spine_z, spine_z[1:]):
                if z0 <= z <= z1:
                    t = smoothstep(z0, z1, z)
                    spine_w[b0] = 1.0 - t
                    spine_w[b1] = t
                    break
        if whole_head and z > 1.38:
            # Keeps cute single-piece creatures (penguin/naiwa) from pinching neck
            t_hd = smoothstep(1.38, 1.56, z)
            spine_w = {"Chest": 1.0 - t_hd, "Head": t_hd}

        # Arm blend (smooth shoulder zone outside shoulder_rx)
        ax = abs(x)
        if z > 1.12 and z < 1.58 and ax > self.shoulder_rx * 0.62:
            side = "L" if x >= 0 else "R"
            p_sh = self.anc[f"UpperArm.{side}"]
            p_el = self.anc[f"LowerArm.{side}"]
            p_ha = self.anc[f"Hand.{side}"]
            d_u, t_u = self._dist_seg(p, p_sh, p_el)
            d_l, t_l = self._dist_seg(p, p_el, p_ha)
            d_arm = min(d_u, d_l)
            arm_mask = smoothstep(self.shoulder_rx * 0.68, self.shoulder_rx * 1.04, ax)
            arm_mask *= 1.0 - smoothstep(self.arm_r * 1.45, self.arm_r * 2.45, d_arm)
            if arm_mask > 0.005:
                el_x = abs(p_el.x)
                ha_x = abs(p_ha.x)
                if ax < el_x + 0.055:
                    t_e = smoothstep(el_x - 0.055, el_x + 0.055, ax)
                    arm_w = {f"UpperArm.{side}": 1.0 - t_e, f"LowerArm.{side}": t_e}
                else:
                    t_h = smoothstep(ha_x - 0.052, ha_x + 0.025, ax)
                    arm_w = {f"LowerArm.{side}": 1.0 - t_h, f"Hand.{side}": t_h}
                out: dict[str, float] = {}
                for k, v in spine_w.items():
                    out[k] = out.get(k, 0.0) + v * (1.0 - arm_mask)
                for k, v in arm_w.items():
                    out[k] = out.get(k, 0.0) + v * arm_mask
                return out

        # Leg blend below hip_z
        if z < self.hip_z + 0.10:
            side = "L" if x >= 0 else "R"
            p_kn = self.anc[f"LowerLeg.{side}"]
            p_ft = self.anc[f"Foot.{side}"]
            leg_mask = 1.0 - smoothstep(self.hip_z - 0.08, self.hip_z + 0.09, z)
            if leg_mask > 0.005:
                if z > p_kn.z - 0.07:
                    t_k = smoothstep(p_kn.z - 0.07, p_kn.z + 0.07, z)
                    leg_w = {f"LowerLeg.{side}": 1.0 - t_k, f"UpperLeg.{side}": t_k}
                elif z > p_ft.z + 0.13:
                    leg_w = {f"LowerLeg.{side}": 1.0}
                else:
                    t_f = smoothstep(p_ft.z + 0.02, p_ft.z + 0.13, z)
                    leg_w = {f"Foot.{side}": 1.0 - t_f, f"LowerLeg.{side}": t_f}
                out = {}
                for k, v in spine_w.items():
                    out[k] = out.get(k, 0.0) + v * (1.0 - leg_mask)
                for k, v in leg_w.items():
                    out[k] = out.get(k, 0.0) + v * leg_mask
                return out

        return spine_w

    def bind_object(self, obj: bpy.types.Object, bind):
        """Attach an existing world-space mesh object to CharacterArmature with normalized <=4 bone weights."""
        if bind is None:
            self.display.append(obj)
            return obj
        mesh = obj.data
        world_cos = [v.co.copy() for v in mesh.vertices]
        mesh.transform(self.inverse_arm)
        mesh.update()
        obj.parent = self.arm
        self.bound.append(obj)

        vg_cache: dict[str, bpy.types.VertexGroup] = {}
        if isinstance(bind, str):
            obj.vertex_groups.new(name=bind).add(list(range(len(world_cos))), 1.0, "REPLACE")
        else:
            for vi, p in enumerate(world_cos):
                wdict = bind(p)
                items = sorted(
                    ((k, v) for k, v in wdict.items() if k in self.arm.data.bones and v > 0.002),
                    key=lambda kv: kv[1],
                    reverse=True,
                )[:4]
                total = sum(v for _, v in items) or 1.0
                for bname, wval in items:
                    if bname not in vg_cache:
                        vg_cache[bname] = obj.vertex_groups.new(name=bname)
                    vg_cache[bname].add([vi], wval / total, "REPLACE")

        mod = obj.modifiers.new("Armature", "ARMATURE")
        mod.object = self.arm
        return obj

    def build_voxel_part(
        self,
        name: str,
        vol: VoxelVolume,
        mat: bpy.types.Material,
        bind=None,
        *,
        voxel_size: float = 0.013,
        smooth_iters: int = 12,
        smooth_factor: float = 0.58,
        decimate_ratio: float = 0.52,
        paint_fn=None,
        clip_z_min: float | None = None,
        clip_z_max: float | None = None,
        solidify: float = 0.0,
        uv_fn=None,
    ) -> bpy.types.Object:
        """Fuse a VoxelVolume into a silky-smooth watertight organic mesh or clean garment shell."""
        raw_mesh = bpy.data.meshes.new(name + "_Raw")
        vol.bm.to_mesh(raw_mesh)
        vol.bm.free()

        obj = bpy.data.objects.new(name, raw_mesh)
        bpy.context.scene.collection.objects.link(obj)

        rem = obj.modifiers.new("VoxelRemesh", "REMESH")
        rem.mode = "VOXEL"
        rem.voxel_size = voxel_size
        rem.adaptivity = 0.0012
        rem.use_smooth_shade = True

        sm = obj.modifiers.new("OrganicSmooth", "SMOOTH")
        sm.factor = smooth_factor
        sm.iterations = smooth_iters

        if decimate_ratio < 0.99:
            dec = obj.modifiers.new("Decimate", "DECIMATE")
            dec.decimate_type = "COLLAPSE"
            dec.ratio = decimate_ratio

        mesh = apply_modifiers_to_mesh(obj)

        # Optional clean garment hem/neck slicing via BMesh bisect!
        if clip_z_min is not None or clip_z_max is not None:
            bm = bmesh.new()
            bm.from_mesh(mesh)
            if clip_z_min is not None:
                geom = list(bm.verts) + list(bm.edges) + list(bm.faces)
                bmesh.ops.bisect_plane(
                    bm, geom=geom, plane_co=(0, 0, clip_z_min), plane_no=(0, 0, 1), clear_inner=True, clear_outer=False
                )
            if clip_z_max is not None:
                geom = list(bm.verts) + list(bm.edges) + list(bm.faces)
                bmesh.ops.bisect_plane(
                    bm, geom=geom, plane_co=(0, 0, clip_z_max), plane_no=(0, 0, -1), clear_inner=True, clear_outer=False
                )
            bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
            bm.to_mesh(mesh)
            bm.free()
            if solidify > 0.0:
                sol = obj.modifiers.new("GarmentRim", "SOLIDIFY")
                sol.thickness = solidify
                sol.offset = -1.0
                sol.use_rim = True
                mesh = apply_modifiers_to_mesh(obj)

        # Triangulate & smooth normals cleanly
        bm_f = bmesh.new()
        bm_f.from_mesh(mesh)
        bmesh.ops.triangulate(bm_f, faces=bm_f.faces)
        bmesh.ops.recalc_face_normals(bm_f, faces=bm_f.faces)
        bm_f.to_mesh(mesh)
        bm_f.free()
        set_smooth_all(mesh, True)

        if uv_fn is not None:
            uv_layer = mesh.uv_layers.new(name="UVMap")
            for loop in mesh.loops:
                p = mesh.vertices[loop.vertex_index].co
                uv_layer.data[loop.index].uv = uv_fn(p)

        if paint_fn is not None:
            vcol = mesh.color_attributes.new(name="Col", type="BYTE_COLOR", domain="CORNER")
            vert_rgbs = []
            for v in mesh.vertices:
                p, n = v.co, v.normal
                val = paint_fn(p, n)
                if isinstance(val, int):
                    r, g, b = hex_rgb_lin(val)
                else:
                    r, g, b = val[0], val[1], val[2]
                # Soft contact AO + studio top-bounce
                ao = 0.94 + 0.08 * clamp01(n.z * 0.5 + 0.5)
                if p.z < 0.84 and abs(p.x) < 0.075:
                    ao *= 0.84 + 0.16 * smoothstep(0.0, 0.075, abs(p.x))
                if 1.24 < p.z < 1.37 and 0.14 < abs(p.x) < 0.25 and n.z < -0.15:
                    ao *= 0.86
                vert_rgbs.append((clamp01(r * ao), clamp01(g * ao), clamp01(b * ao)))
            for poly in mesh.polygons:
                for li in poly.loop_indices:
                    cr, cg, cb = vert_rgbs[mesh.loops[li].vertex_index]
                    vcol.data[li].color = (cr, cg, cb, 1.0)

        mesh.materials.clear()
        mesh.materials.append(mat)
        if bind is None:
            bind = self.organic_weights
        return self.bind_object(obj, bind)

    def add_ict_head(
        self,
        name: str,
        *,
        center=(0.0, -0.042, 1.69),
        scale=(0.0128, 0.0128, 0.0128),
        expressions: dict[str, float] | None = None,
        identities: dict[str, float] | None = None,
        sculpt_fn=None,
        skin_hex: int = 0xE2B290,
        lip_hex: int = 0xBA7266,
        brow_hex: int = 0x201815,
        cheek_blush: float = 0.18,
        stubble: float = 0.0,
        mustache_fn=None,
        iris_hex: int = 0x2E1A0E,
        hairline_fn=None,
        hair_hex: int = 0x1A1716,
        decimate: float = 0.45,
        neck_bottom_z: float = 1.41,
    ) -> bpy.types.Object:
        """Build a realistic anatomical human head from MIT ICT-FaceKit with ARKit expressions & painted skin."""
        neutral_path = self.ict_dir / "generic_neutral_mesh.obj"
        if not neutral_path.exists():
            raise FileNotFoundError(f"ICT-FaceKit not found at {neutral_path}")

        before = set(bpy.data.objects)
        bpy.ops.wm.obj_import(filepath=str(neutral_path))
        obj = next(o for o in bpy.data.objects if o not in before and o.type == "MESH")
        obj.name = name

        # Apply matrix_world (OBJ importer may set 90° X rotation)
        mesh = obj.data
        mesh.transform(obj.matrix_world)
        obj.matrix_world.identity()

        # Read neutral verts in OBJ coordinates for exact blendshape delta addition!
        base_obj = _read_obj_verts(neutral_path)
        n_v = len(mesh.vertices)
        # Note: Blender OBJ importer applies axis conversion (Y-up -> Z-up: x, -z, y)
        # Verify delta mapping directly using Blender's imported base vs OBJ base:
        cur_pts = np.empty(n_v * 3, dtype=np.float32)
        mesh.vertices.foreach_get("co", cur_pts)
        cur_pts = cur_pts.reshape((n_v, 3))

        # Apply identity & expression OBJ deltas in Blender axis space (x, -z, y)
        delta = np.zeros_like(cur_pts)
        all_morphs = {}
        if identities:
            all_morphs.update(identities)
        if expressions:
            all_morphs.update(expressions)

        for morph_name, w in all_morphs.items():
            if abs(w) < 1e-4:
                continue
            mpath = self.ict_dir / f"{morph_name}.obj"
            if not mpath.exists():
                continue
            mv = _read_obj_verts(mpath)
            if len(mv) != len(base_obj) or len(mv) != n_v:
                continue
            d_obj = mv - base_obj
            # Match Blender OBJ importer's default forward=-Z, up=Y -> (x, -z, y)
            d_bl = np.stack([d_obj[:, 0], -d_obj[:, 2], d_obj[:, 1]], axis=1)
            delta += w * d_bl

        cur_pts = cur_pts + delta

        # Remove invisible utility sub-meshes AND recessed M_Iris (outer M_Sclera gets the full sclera+iris UV texture!)
        mat_names = [m.name for m in mesh.materials]
        drop_mats = {
            i
            for i, mn in enumerate(mat_names)
            if mn in ("M_LacrimalFluid", "M_EyeBlend", "M_EyeOcclusion", "M_IrisLeft", "M_IrisRight")
        }
        skin_mats = {i for i, mn in enumerate(mat_names) if mn in ("M_Face", "M_BackHead")}
        sclera_mats = {i for i, mn in enumerate(mat_names) if mn in ("M_ScleraLeft", "M_ScleraRight")}
        teeth_mats = {i for i, mn in enumerate(mat_names) if mn == "M_Teeth"}
        gums_mats = {i for i, mn in enumerate(mat_names) if mn == "M_GumsTongue"}
        lash_mats = {i for i, mn in enumerate(mat_names) if mn == "M_EyeLashes"}

        # Apply character-specific sculpt in ICT local cm space BEFORE world placement
        sx, sy, sz = scale if isinstance(scale, (tuple, list)) else (scale, scale, scale)
        cx, cy, cz = center
        if sculpt_fn is not None:
            for i in range(n_v):
                cur_pts[i] = sculpt_fn(cur_pts[i])

        # Transform to world coordinates
        cur_pts[:, 0] = cur_pts[:, 0] * sx + cx
        cur_pts[:, 1] = cur_pts[:, 1] * sy + cy
        cur_pts[:, 2] = cur_pts[:, 2] * sz + cz

        # Cleanly clip ICT-FaceKit's flared clavicle/shoulder skirt right at the base of the cylindrical neck!
        neck_cut_z = cz - 0.142

        mesh.vertices.foreach_set("co", cur_pts.ravel())
        mesh.update()

        bm = bmesh.new()
        bm.from_mesh(mesh)
        to_del = []
        for f in bm.faces:
            if f.material_index in drop_mats:
                to_del.append(f)
            elif f.material_index in skin_mats and any(v.co.z < neck_cut_z for v in f.verts):
                to_del.append(f)
        if to_del:
            bmesh.ops.delete(bm, geom=to_del, context="FACES")

        # Append a clean smooth cylindrical neck sleeve extending down into shirt/jacket collar!
        n_seg = 24
        neck_rows = []
        for zn, r_n in ((neck_bottom_z, 0.062), (0.5 * (neck_bottom_z + neck_cut_z), 0.061), (neck_cut_z + 0.015, 0.063)):
            row = []
            for k in range(n_seg):
                a = math.tau * k / n_seg
                row.append(bm.verts.new((cx + math.cos(a) * r_n, cy + 0.008 + math.sin(a) * r_n, zn)))
            neck_rows.append(row)
        skin_mat_idx = next(iter(skin_mats))
        for ri in range(len(neck_rows) - 1):
            for k in range(n_seg):
                k2 = (k + 1) % n_seg
                nf = bm.faces.new((neck_rows[ri][k], neck_rows[ri][k2], neck_rows[ri + 1][k2], neck_rows[ri + 1][k]))
                nf.material_index = skin_mat_idx
                nf.smooth = True

        # Pre-compute material index remap for non-skin anatomical features BEFORE bmesh.to_mesh!
        parts_remap = {}
        for old_i in sclera_mats:
            parts_remap[old_i] = 0
        for old_i in teeth_mats:
            parts_remap[old_i] = 1
        for old_i in gums_mats:
            parts_remap[old_i] = 2
        for old_i in lash_mats:
            parts_remap[old_i] = 3

        bm_skin = bmesh.new()
        bm_parts = bmesh.new()
        for target_bm, keep_set, use_remap in (
            (bm_skin, skin_mats, False),
            (bm_parts, sclera_mats | teeth_mats | gums_mats | lash_mats, True),
        ):
            vmap = {}
            uv_src = bm.loops.layers.uv.active
            uv_dst = target_bm.loops.layers.uv.new("UVMap") if uv_src else None
            for f in bm.faces:
                if f.material_index not in keep_set:
                    continue
                nvs = []
                for v in f.verts:
                    if v.index not in vmap:
                        vmap[v.index] = target_bm.verts.new(v.co)
                    nvs.append(vmap[v.index])
                try:
                    nf = target_bm.faces.new(nvs)
                    nf.material_index = parts_remap.get(f.material_index, 0) if use_remap else 0
                    nf.smooth = True
                    if uv_src and uv_dst:
                        for l_src, l_dst in zip(f.loops, nf.loops):
                            l_dst[uv_dst].uv = l_src[uv_src].uv
                except ValueError:
                    pass
        bm.free()

        # Remove temporary imported object
        bpy.data.objects.remove(obj, do_unlink=True)
        bpy.data.meshes.remove(mesh)

        # ---- Build Skin Mesh ----
        bmesh.ops.recalc_face_normals(bm_skin, faces=bm_skin.faces)
        bmesh.ops.triangulate(bm_skin, faces=bm_skin.faces)
        skin_mesh = bpy.data.meshes.new(name + "_SkinMesh")
        bm_skin.to_mesh(skin_mesh)
        bm_skin.free()
        skin_obj = bpy.data.objects.new(name + "_Skin", skin_mesh)
        bpy.context.scene.collection.objects.link(skin_obj)
        if decimate < 0.99:
            dmod = skin_obj.modifiers.new("OptimizeHead", "DECIMATE")
            dmod.ratio = decimate
            skin_mesh = apply_modifiers_to_mesh(skin_obj)
        set_smooth_all(skin_mesh, True)

        # Paint realistic anatomical skin colors directly onto ICT head vertices!
        skin_rgb = hex_rgb_lin(skin_hex)
        lip_rgb = hex_rgb_lin(lip_hex)
        brow_rgb = hex_rgb_lin(brow_hex)
        hair_rgb = hex_rgb_lin(hair_hex)
        blush_rgb = mix_rgb(skin_rgb, hex_rgb_lin(0xD86862), 0.55)
        warm_shadow = (skin_rgb[0] * 0.72, skin_rgb[1] * 0.64, skin_rgb[2] * 0.58)

        vcol = skin_mesh.color_attributes.new(name="Col", type="BYTE_COLOR", domain="CORNER")
        vrgbs = []
        for v in skin_mesh.vertices:
            p, n = v.co, v.normal
            # Convert back to ICT cm coords for exact landmark-aligned painting!
            lx = (p.x - cx) / sx
            ly = (p.y - cy) / sy
            lz = (p.z - cz) / sz
            col = skin_rgb

            if ly < -3.0:
                # Subtle cheek blush & nose-tip warmth
                cheek = math.exp(-0.5 * (((abs(lx) - 4.2) / 2.2) ** 2 + ((lz - 0.1) / 1.9) ** 2))
                nose_w = math.exp(-0.5 * ((lx / 1.4) ** 2 + ((lz - 0.1) / 1.2) ** 2)) * smoothstep(-9.0, -11.2, ly)
                col = mix_rgb(col, blush_rgb, clamp01(cheek * cheek_blush + nose_w * 0.14))

                # Eye-socket soft shadow (adds huge realism!)
                eye_sock = math.exp(-0.5 * (((abs(lx) - 3.0) / 1.55) ** 2 + ((lz - 3.55) / 1.05) ** 2))
                col = mix_rgb(col, warm_shadow, eye_sock * 0.22)

                # Eyebrows (soft arched anatomical brow placement on ICT supraorbital ridge!)
                brow_arch = 5.45 + 0.55 * math.exp(-((abs(lx) - 3.2) / 1.5) ** 2) - 0.08 * max(0.0, abs(lx) - 3.6) ** 2
                brow_m = (
                    math.exp(-0.5 * (((lz - brow_arch) / 0.42) ** 2))
                    * smoothstep(0.95, 1.55, abs(lx))
                    * (1.0 - smoothstep(4.9, 5.8, abs(lx)))
                    * smoothstep(-6.0, -8.2, ly)
                )
                col = mix_rgb(col, brow_rgb, clamp01(brow_m * 0.85))

                # Lips (anatomical upper & lower lip Cupid's bow zone!)
                lip_w = 2.65
                lip_m = (
                    math.exp(-0.5 * ((lx / lip_w) ** 2 + ((lz + 3.45) / 0.72) ** 2))
                    * smoothstep(-8.2, -9.8, ly)
                )
                col = mix_rgb(col, lip_rgb, clamp01(lip_m * 0.72))

                # Subtle nostril shadow
                nostril = math.exp(-0.5 * (((abs(lx) - 0.85) / 0.48) ** 2 + ((lz + 0.65) / 0.42) ** 2)) * smoothstep(-9.5, -10.5, ly)
                col = mix_rgb(col, (0.14, 0.08, 0.07), clamp01(nostril * 0.55))

                # Optional stubble / mustache
                if stubble > 0.0:
                    st_m = (
                        math.exp(-0.5 * ((lx / 3.8) ** 2 + ((lz + 5.2) / 2.2) ** 2))
                        * smoothstep(-7.0, -9.0, ly)
                    )
                    col = mix_rgb(col, (0.18, 0.15, 0.14), clamp01(st_m * stubble))
                if mustache_fn is not None:
                    mm = mustache_fn(lx, ly, lz)
                    if mm > 0.01:
                        col = mix_rgb(col, brow_rgb, clamp01(mm))

            # Optional buzzed scalp / hairline shading directly on BackHead
            if hairline_fn is not None:
                hm = hairline_fn(lx, ly, lz)
                if hm > 0.01:
                    col = mix_rgb(col, hair_rgb, clamp01(hm))

            # Soft AO under chin & ears
            ao = 0.94 + 0.08 * clamp01(n.z * 0.5 + 0.5)
            if lz < -6.5 and n.z < -0.2:
                ao *= 0.84
            vrgbs.append((clamp01(col[0] * ao), clamp01(col[1] * ao), clamp01(col[2] * ao)))

        for poly in skin_mesh.polygons:
            for li in poly.loop_indices:
                cr, cg, cb = vrgbs[skin_mesh.loops[li].vertex_index]
                vcol.data[li].color = (cr, cg, cb, 1.0)

        skin_mat = make_vcol_mat(name + "_SkinMat", roughness=0.66, coat=0.04)
        skin_mesh.materials.clear()
        skin_mesh.materials.append(skin_mat)

        # ---- Build Eyes / Teeth / Lashes Mesh (append material slots BEFORE to_mesh so indices stay intact!) ----
        bmesh.ops.recalc_face_normals(bm_parts, faces=bm_parts.faces)
        bmesh.ops.triangulate(bm_parts, faces=bm_parts.faces)
        parts_mesh = bpy.data.meshes.new(name + "_FeaturesMesh")

        m_eye = make_iris_texture_mat(
            name + "_Eyeball", iris_hex=iris_hex, outer_hex=0x0B0604, pupil_r=0.145, iris_r=0.285, glossy=True
        )
        m_teeth = make_mat(name + "_Teeth", 0xEFECE2, roughness=0.22, coat=0.45)
        m_gums = make_mat(name + "_Gums", 0x7A3032, roughness=0.48)
        m_lash = make_mat(name + "_Lashes", brow_hex, roughness=0.65)
        for fm in (m_eye, m_teeth, m_gums, m_lash):
            parts_mesh.materials.append(fm)

        bm_parts.to_mesh(parts_mesh)
        bm_parts.free()
        set_smooth_all(parts_mesh, True)

        # Project front-facing planar circle UVs onto each outer eyeball (M_ScleraLeft/Right) so iris centers cleanly!
        uv_layer = parts_mesh.uv_layers.active or parts_mesh.uv_layers.new(name="UVMap")
        for side_sign in (-1.0, 1.0):
            eye_vs = set()
            for poly in parts_mesh.polygons:
                if poly.material_index == 0:
                    cx_p = sum(parts_mesh.vertices[vi].co.x for vi in poly.vertices) / len(poly.vertices)
                    if (cx_p >= cx) == (side_sign > 0):
                        eye_vs.update(poly.vertices)
            if not eye_vs:
                continue
            pts = np.array([tuple(parts_mesh.vertices[vi].co) for vi in eye_vs])
            ec_x = float(pts[:, 0].mean())
            ec_z = float(pts[:, 2].mean())
            ey_min = float(pts[:, 1].min())
            er = max(float(np.ptp(pts[:, 0])), float(np.ptp(pts[:, 2]))) * 0.50
            for poly in parts_mesh.polygons:
                if poly.material_index == 0 and poly.vertices[0] in eye_vs:
                    for li in poly.loop_indices:
                        co = parts_mesh.vertices[parts_mesh.loops[li].vertex_index].co
                        if co.y < ey_min + er * 1.15:
                            u = 0.5 + (co.x - ec_x) / (er * 2.0)
                            v = 0.5 + (co.z - ec_z) / (er * 2.0)
                        else:
                            # Back half of eyeball -> pure sclera corner
                            u, v = 0.05, 0.05
                        uv_layer.data[li].uv = (u, v)

        parts_obj = bpy.data.objects.new(name + "_Features", parts_mesh)
        bpy.context.scene.collection.objects.link(parts_obj)

        # Bind head+neck smoothly
        def head_neck_bind(p: Vector) -> dict[str, float]:
            if p.z >= 1.485:
                return {"Head": 1.0}
            if p.z <= 1.395:
                return {"Chest": 1.0}
            t_h = smoothstep(1.395, 1.485, p.z)
            return {"Head": t_h, "Chest": 1.0 - t_h}

        self.bind_object(skin_obj, head_neck_bind)
        self.bind_object(parts_obj, "Head")
        return skin_obj

    def mesh(self, name, verts, faces, mat, bind, *, smooth=True, paint=None, uv=None):
        verts = [tuple(v) for v in verts]
        data = bpy.data.meshes.new(name)
        data.from_pydata(verts, [], faces)
        data.polygons.foreach_set("use_smooth", [smooth] * len(data.polygons))
        data.materials.append(mat)
        if paint is not None:
            colors = data.color_attributes.new(name="Col", type="BYTE_COLOR", domain="POINT")
            for color, p in zip(colors.data, verts):
                value = paint(p)
                color.color = hex_lin(value) if isinstance(value, int) else value
        if uv is not None:
            layer = data.uv_layers.new(name="UVMap")
            for loop in data.loops:
                layer.uv[loop.index].vector = uv[loop.vertex_index]
        data.update()
        obj = bpy.data.objects.new(name, data)
        bpy.context.scene.collection.objects.link(obj)
        return self.bind_object(obj, bind)

    def ellipsoid(self, name, center, radii, mat, bind, *, rotation=(0, 0, 0), segments=32, rings=20, deform=None, paint=None, uv_spherical=False):
        rot = Euler(rotation).to_matrix()
        center = Vector(center)
        rx, ry, rz = radii if isinstance(radii, (tuple, list)) else (radii, radii, radii)
        verts = []
        uvs = []
        for i in range(1, rings):
            phi = math.pi * i / rings
            for j in range(segments):
                theta = math.tau * j / segments
                local = Vector((rx * math.sin(phi) * math.cos(theta), ry * math.sin(phi) * math.sin(theta), -rz * math.cos(phi)))
                verts.append(center + rot @ local)
                if uv_spherical:
                    # Front-facing planar circle UV for eyeballs (facing -Y)
                    uvs.append((0.5 + 0.5 * math.sin(phi) * math.cos(theta), 0.5 - 0.5 * math.cos(phi)))
        lo, hi = len(verts), len(verts) + 1
        verts += [center + rot @ Vector((0, 0, z)) for z in (-rz, rz)]
        if uv_spherical:
            uvs += [(0.5, 0.0), (0.5, 1.0)]
        faces = ring_faces(rings - 1, segments, caps=False)
        last = (rings - 2) * segments
        for j in range(segments):
            n = (j + 1) % segments
            faces.extend(((lo, n, j), (hi, last + j, last + n)))
        if deform is not None:
            verts = [deform(tuple(v)) for v in verts]
        return self.mesh(name, verts, faces, mat, bind, paint=paint, uv=uvs if uv_spherical else None)

    def loft(self, name, rows, mat, bind, *, segments=40, shape=None, paint=None, subdivisions=4, caps=True, uv_fn=None):
        rows = [tuple(row) if len(row) == 5 else (*row, 0.0) for row in rows]
        rows = list(interpolate(rows, subdivisions=subdivisions, transition=lambda p, a, b, t: (a[0] + (b[0] - a[0]) * t, *p[1:])))
        vertices = []
        uvs = []
        for ri, (z, rx, ry, y, x) in enumerate(rows):
            for j in range(segments):
                a = math.tau * j / segments
                p = (x + max(rx, 0.001) * math.cos(a), y + max(ry, 0.001) * math.sin(a), z)
                pt = shape(a, p) if shape is not None else p
                vertices.append(pt)
                if uv_fn is not None:
                    uvs.append(uv_fn(a, ri / max(1, len(rows) - 1), pt))
        return self.mesh(name, vertices, ring_faces(len(rows), segments, caps=caps), mat, bind, paint=paint, uv=uvs if uv_fn else None)

    def sweep(self, name, points, radii, mat, bind, *, segments=16, paint=None, subdivisions=3):
        if isinstance(radii, (int, float)):
            radii = [radii] * len(points)
        radii = [rad if isinstance(rad, (tuple, list)) else (rad, rad) for rad in radii]
        rows = list(interpolate([(*point, *radius) for point, radius in zip(points, radii)], subdivisions=subdivisions))
        points_v = [Vector(row[:3]) for row in rows]
        tangent = (points_v[1] - points_v[0]).normalized()
        ref = Vector((0, 0, 1)) if abs(tangent.z) < 0.9 else Vector((0, 1, 0))
        u = tangent.cross(ref).normalized()
        verts = []
        for i, point in enumerate(points_v):
            tangent = (points_v[min(i + 1, len(points_v) - 1)] - points_v[max(i - 1, 0)]).normalized()
            u -= tangent * tangent.dot(u)
            if u.length < 1e-6:
                u = tangent.cross(Vector((1, 0, 0)) if abs(tangent.x) < 0.9 else Vector((0, 1, 0)))
            u.normalize()
            v = tangent.cross(u).normalized()
            rx, ry = (max(0.0004, a) for a in rows[i][3:])
            for j in range(segments):
                angle = math.tau * j / segments
                verts.append(point + u * math.cos(angle) * rx + v * math.sin(angle) * ry)
        return self.mesh(name, verts, ring_faces(len(rows), segments), mat, bind, paint=paint)

    def shoe_pair(self, name, mat, *, sole_mat=None, width=0.072, length_front=0.145, length_back=0.078, height=0.092, y_shift=-0.060):
        """Sculpted rounded footwear pair bound cleanly to Foot.L and Foot.R."""
        for side in ("L", "R"):
            cx = self.anc[f"Foot.{side}"].x
            stations = [
                (0.002, width * 0.96, y_shift - length_front * 0.96, y_shift + length_back * 0.95),
                (0.018, width * 1.02, y_shift - length_front, y_shift + length_back),
                (height * 0.55, width * 0.96, y_shift - length_front * 0.92, y_shift + length_back * 0.92),
                (height, width * 0.80, y_shift - length_front * 0.45, y_shift + length_back * 0.78),
            ]
            bm_s = bmesh.new()
            n_s = 20
            rings_s = []
            for zs, hx, yf, yb in stations:
                yc = 0.5 * (yf + yb)
                hy = 0.5 * (yb - yf)
                ring = []
                for k in range(n_s):
                    a = math.tau * k / n_s
                    ca, sa = math.cos(a), math.sin(a)
                    ring.append(bm_s.verts.new((cx + ca * hx, yc + sa * hy, zs)))
                rings_s.append(ring)
            for r in range(len(rings_s) - 1):
                for k in range(n_s):
                    k2 = (k + 1) % n_s
                    bm_s.faces.new((rings_s[r][k], rings_s[r][k2], rings_s[r + 1][k2], rings_s[r + 1][k]))
            vb = bm_s.verts.new((cx, 0.5 * (stations[0][2] + stations[0][3]), 0.0))
            vt = bm_s.verts.new((cx, 0.5 * (stations[-1][2] + stations[-1][3]), height + 0.008))
            for k in range(n_s):
                k2 = (k + 1) % n_s
                bm_s.faces.new((rings_s[0][k2], rings_s[0][k], vb))
                bm_s.faces.new((rings_s[-1][k], rings_s[-1][k2], vt))
            bmesh.ops.recalc_face_normals(bm_s, faces=bm_s.faces)
            bmesh.ops.triangulate(bm_s, faces=bm_s.faces)
            msh = bpy.data.meshes.new(f"{name}_{side}")
            bm_s.to_mesh(msh)
            bm_s.free()
            set_smooth_all(msh, True)
            msh.materials.append(mat)
            obj = bpy.data.objects.new(f"{name}_{side}", msh)
            bpy.context.scene.collection.objects.link(obj)
            self.bind_object(obj, f"Foot.{side}")

            if sole_mat is not None:
                self.loft(
                    f"{name}_Sole_{side}",
                    [
                        (0.000, width * 1.02, 0.5 * (length_front + length_back) * 1.01, y_shift - 0.5 * (length_front - length_back), cx),
                        (0.017, width * 1.04, 0.5 * (length_front + length_back) * 1.02, y_shift - 0.5 * (length_front - length_back), cx),
                    ],
                    sole_mat,
                    f"Foot.{side}",
                    segments=24,
                    subdivisions=2,
                )

    def hands(self, color, *, scale: float = 1.0, fingers: int = 4, flat_z: float = 1.0):
        """Reuse the game's handlebar grip geometry with Basis / Grip.L / Grip.R morph targets."""
        builder = OrganicAvatarBuilder(self.arm, self.anc)
        is_hex = isinstance(color, int)
        builder.add_sculpted_hands(color if is_hex else 0x8E7661, num_fingers=fingers, scale=scale, flat_z=flat_z)
        builder.body_bm.free()
        neutral = builder.prop_parts[0][0].data.materials[0]
        mat = neutral if is_hex else color
        verts, left, right, faces, weights = [], [], [], [], []
        for obj, bind in builder.prop_parts:
            offset = len(verts)
            coords = [v.co.copy() for v in obj.data.vertices]
            verts.extend(coords)
            left.extend(coords)
            right.extend(coords)
            weights.extend(bind(co) for co in coords)
            faces.extend(tuple(offset + i for i in face.vertices) for face in obj.data.polygons)
            data = obj.data
            bpy.data.objects.remove(obj, do_unlink=True)
            bpy.data.meshes.remove(data)
        for base, l_grip, r_grip, part_faces, _, bone in builder.morph_parts:
            offset = len(verts)
            verts.extend(base)
            left.extend(l_grip)
            right.extend(r_grip)
            weights.extend({bone: 1.0} for _ in base)
            faces.extend(tuple(offset + i for i in face) for face in part_faces)
        index = iter(weights)
        self.grip = self.mesh("Hands | handlebar grip", verts, faces, mat, lambda _: next(index))
        self.grip.shape_key_add(name="Basis", from_mix=False)
        for name, coords in (("Grip.L", left), ("Grip.R", right)):
            key = self.grip.shape_key_add(name=name, from_mix=False)
            for vert, point in zip(key.data, coords):
                vert.co = self.inverse_arm @ point
        if not is_hex:
            bpy.data.materials.remove(neutral)

    def export(self, target: Path, name: str):
        """Export rigged rest-pose GLB keeping vertex-colored & textured/solid primitives cleanly separated."""
        batches = []
        groups = {False: [], True: []}
        for obj in self.bound:
            if obj != self.grip:
                has_vcol = "Col" in obj.data.color_attributes
                groups[has_vcol].append(obj)
        for painted, meshes in groups.items():
            if not meshes:
                continue
            bpy.ops.object.select_all(action="DESELECT")
            for obj in meshes:
                obj.select_set(True)
            bpy.context.view_layer.objects.active = meshes[0]
            if len(meshes) > 1:
                bpy.ops.object.join()
            meshes[0].name = name + ("_Paint" if painted else "")
            batches.append(meshes[0])
        bpy.ops.object.select_all(action="DESELECT")
        for obj in batches:
            obj.select_set(True)
        assert self.grip is not None, f"{name} missing sculpted Grip.L/Grip.R hands"
        self.grip.name = name + "_Grip"
        self.grip.select_set(True)
        root = self.arm
        while root is not None:
            root.select_set(True)
            root = root.parent
        bpy.ops.export_scene.gltf(
            filepath=str(target),
            export_format="GLB",
            use_selection=True,
            export_yup=True,
            export_animations=False,
            export_skins=True,
            export_normals=True,
            export_texcoords=True,
            export_morph=True,
            export_morph_normal=True,
            export_def_bones=False,
        )


def aim(obj, target):
    obj.rotation_euler = (Vector(target) - obj.location).to_track_quat("-Z", "Y").to_euler()


def pose_toward(rider: Rider, name: str, child: str, target):
    arm = rider.arm
    bone = arm.pose.bones[name]
    origin = arm.matrix_world @ bone.head
    current = arm.matrix_world @ arm.pose.bones[child].head - origin
    rotation = current.rotation_difference(Vector(target) - origin)
    basis = (arm.matrix_world @ bone.matrix).to_quaternion()
    bone.rotation_mode = "QUATERNION"
    bone.rotation_quaternion = bone.rotation_quaternion @ basis.inverted() @ rotation @ basis
    bpy.context.view_layer.update()


def reach(rider: Rider, side: str, target):
    upper, lower, hand = (name + "." + side for name in ("UpperArm", "LowerArm", "Hand"))
    start, elbow, wrist = (rider.anc[name] for name in (upper, lower, hand))
    a, b = (elbow - start).length, (wrist - elbow).length
    direction = Vector(target) - start
    length = min(direction.length, a + b - 0.001)
    direction.normalize()
    pole = Vector((1 if side == "L" else -1, 0, -0.25))
    pole = (pole - direction * pole.dot(direction)).normalized()
    along = (a * a - b * b + length * length) / (2 * length)
    bend = math.sqrt(max(0.0, a * a - along * along))
    pose_toward(rider, upper, lower, start + direction * along + pole * bend)
    pose_toward(rider, lower, hand, start + direction * length)


def studio(rider: Rider, idx: int):
    # Natural relaxed pose for studio preview (GLB was already exported in rest T-pose!)
    for side, s in (("L", 1), ("R", -1)):
        if idx in (1, 6):
            reach(rider, side, (s * 0.165, -0.335, 1.07))
            continue
        for name, angle in (("UpperArm", s * (0.98 if idx == 3 else 1.12)), ("LowerArm", s * 0.10)):
            bone = rider.arm.pose.bones[name + "." + side]
            world = (rider.arm.matrix_world @ bone.bone.matrix_local).to_quaternion()
            bone.rotation_mode = "QUATERNION"
            bone.rotation_quaternion = Quaternion(world.inverted() @ Vector((0, 1, 0)), angle)
    if idx == 3:
        reach(rider, "R", (-0.31, -0.28, 1.15))
        wrist = rider.arm.matrix_world @ rider.arm.pose.bones["Hand.R"].head
        for prop in rider.display:
            prop.location = wrist + Vector((-0.02, -0.05, 0.015))
    elif idx == 0:
        reach(rider, "R", (-0.28, -0.20, 1.08))
        wrist = rider.arm.matrix_world @ rider.arm.pose.bones["Hand.R"].head
        for prop in rider.display:
            prop.location = wrist + Vector((0.0, -0.04, 0.02))
    elif idx == 4:
        reach(rider, "R", (-0.26, -0.14, 0.96))
        wrist = rider.arm.matrix_world @ rider.arm.pose.bones["Hand.R"].head
        for prop in rider.display:
            prop.location = wrist + Vector((-0.02, -0.03, 0.0))
    elif idx == 11:
        reach(rider, "R", (-0.30, -0.32, 1.24))
        reach(rider, "L", (0.24, -0.22, 1.06))
        wrist_l = rider.arm.matrix_world @ rider.arm.pose.bones["Hand.L"].head
        for prop in rider.display:
            prop.location = wrist_l + Vector((-0.01, -0.02, 0.05))
    bpy.context.view_layer.update()

    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    scene.world = bpy.data.worlds.new("Studio ambience")
    scene.world.use_nodes = True
    scene.world.node_tree.nodes["Background"].inputs[0].default_value = (0.16, 0.18, 0.22, 1)
    scene.world.node_tree.nodes["Background"].inputs[1].default_value = 0.45
    scene.view_settings.view_transform = "AgX"
    scene.render.resolution_x = 560
    scene.render.resolution_y = 640
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGB"

    for name, point, power, size, color in (
        ("Key", (-2.8, -4.2, 4.6), 650, 3.8, (1.0, 0.93, 0.85)),
        ("Fill", (3.2, -2.4, 3.0), 380, 3.4, (0.76, 0.86, 1.0)),
        ("Rim", (1.4, 2.6, 3.8), 520, 2.8, (0.92, 0.96, 1.0)),
    ):
        light = bpy.data.lights.new(name, "AREA")
        light.energy, light.size, light.color = power, size, color
        obj = bpy.data.objects.new(name, light)
        scene.collection.objects.link(obj)
        obj.location = point
        aim(obj, (0, 0, 1.15))

    bpy.ops.mesh.primitive_plane_add(size=200, location=(0, 0, -0.004))
    ground = bpy.context.object
    ground.name = "Studio floor | not exported"
    ground.data.materials.append(rider.mat("Studio slate", 0x485260, roughness=0.88))

    deps = bpy.context.evaluated_depsgraph_get()
    points = [obj.matrix_world @ Vector(p) for mesh in rider.bound for obj in (mesh.evaluated_get(deps),) for p in obj.bound_box]
    top = max(p.z for p in points)
    cameras = {}
    for label, xyz in (
        ("front", (0, -6, 0)),
        ("side", (6, 0, 0.04)),
        ("back", (0, 6, 0)),
        ("overview", (2.2, -6, 0.28)),
    ):
        target = Vector((-0.14 if label == "overview" and idx == 0 else 0.0, 0.0, top * 0.51))
        frame = max(2.55 if label == "overview" and idx == 0 else 0.0, top * 1.15)
        data = bpy.data.cameras.new(label.title())
        data.type, data.ortho_scale = "ORTHO", frame
        obj = bpy.data.objects.new(label.title(), data)
        scene.collection.objects.link(obj)
        obj.location = target + Vector(xyz)
        aim(obj, target)
        cameras[label] = obj

    # Face close-up camera for quality gate verification
    face_z = min(top - 0.16, 1.69)
    fdata = bpy.data.cameras.new("Face")
    fdata.type, fdata.ortho_scale = "ORTHO", 0.54
    fobj = bpy.data.objects.new("Face", fdata)
    scene.collection.objects.link(fobj)
    fobj.location = Vector((0.12, -4.0, face_z + 0.03))
    aim(fobj, Vector((0.0, -0.05, face_z)))
    cameras["face"] = fobj

    scene.camera = cameras["overview"]
    bpy.ops.object.select_all(action="DESELECT")
    bpy.context.view_layer.objects.active = rider.arm
    return cameras


def showcase(rider: Rider, idx: int, source_dir: Path | None, render_dir: Path | None):
    cameras = studio(rider, idx)
    if source_dir:
        bpy.context.preferences.filepaths.save_version = 0
        bpy.ops.wm.save_as_mainfile(filepath=str(source_dir / f"avatar_{idx}.blend"), compress=True, copy=True)
    if render_dir:
        scene = bpy.context.scene
        for view, camera in cameras.items():
            scene.camera = camera
            for obj in rider.display:
                obj.hide_render = view != "overview"
            scene.render.filepath = str(render_dir / f"{idx:02}-{view}.png")
            bpy.ops.render.render(write_still=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--only", required=True, help="Comma-separated rider IDs (0–9, 11)")
    parser.add_argument("--template", type=Path, default=DEFAULT_RIG, help="Original rider GLB or skeleton-only .blend")
    parser.add_argument("--ict-dir", type=Path, default=DEFAULT_ICT_DIR, help="Path to ICT-FaceKit FaceXModel dir")
    parser.add_argument("--out-dir", type=Path, required=True)
    parser.add_argument("--source-dir", type=Path)
    parser.add_argument("--render-dir", type=Path)
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else [])

    from rider_sculpts_cats import build_alien_cat, build_cowboy_cat, build_shock_cat
    from rider_sculpts_doubao import build_doubao
    from rider_sculpts_mascots import build_log, build_penguin
    from rider_sculpts_naiwa import build_laugh, build_naiwa
    from rider_sculpts_people import build_liangzi, build_madashuai, build_xiaoqin

    builders = {
        0: build_penguin,
        1: build_laugh,
        2: build_shock_cat,
        3: build_liangzi,
        4: build_log,
        5: build_xiaoqin,
        6: build_naiwa,
        7: build_alien_cat,
        8: build_cowboy_cat,
        9: build_doubao,
        11: build_madashuai,
    }
    indices = [int(n) for n in args.only.split(",")]
    if any(i not in builders for i in indices):
        parser.error("--only expects IDs from 0–9 or 11; use create_fandebiao_madashuai_mcp.py for 10")

    target, source, renders = (p.resolve() if p else None for p in (args.out_dir, args.source_dir, args.render_dir))
    for directory in (target, source, renders):
        if directory:
            directory.mkdir(parents=True, exist_ok=True)
    template = args.template.resolve()
    ict_dir = args.ict_dir.resolve()

    for idx in indices:
        rider = Rider(open_rig(template), ict_dir=ict_dir)
        build = builders[idx]
        build(rider)
        name = f"Avatar{idx:02}_{build.__name__.removeprefix('build_')}"
        if source or renders:
            bpy.context.preferences.filepaths.save_version = 0
            raw = target / f".avatar_{idx}_rest.blend"
            bpy.ops.wm.save_as_mainfile(filepath=str(raw), compress=True, copy=True)
            rider.export(target / f"avatar_{idx}.glb", name)
            bpy.ops.wm.open_mainfile(filepath=str(raw), load_ui=False)
            raw.unlink()
            rider = Rider(next(o for o in bpy.context.scene.objects if o.type == "ARMATURE"), ict_dir=ict_dir)
            rider.bound = [o for o in bpy.context.scene.objects if o.type == "MESH" and o.parent == rider.arm]
            rider.display = [o for o in bpy.context.scene.objects if o.type == "MESH" and o.parent is None]
            showcase(rider, idx, source, renders)
        else:
            rider.export(target / f"avatar_{idx}.glb", name)


if __name__ == "__main__":
    main()
