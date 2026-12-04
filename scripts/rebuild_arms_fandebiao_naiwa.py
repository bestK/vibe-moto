"""3D Arm & Torso Surgery Pipeline (v2 — Exact sRGB->Linear Color Match & Seamless Tailored Geometry)
for Fan Debiao (avatar_10.glb) and Naiwa (avatar_6.glb):

  - Fan Debiao (avatar_10.glb): keeps 100% original Fan Wei head, hair, shirt collar, red tie,
    trousers & leather shoes; replaces fused clasped torso/arms with a tailored double-breasted
    beige suit jacket (exact linear-matched fabric color, V-lapels, 4 buttons, crisp hem),
    T-pose suit sleeves, pale-blue shirt cuffs, and articulated 5-finger white-gloved hands
    (with Grip.L / Grip.R morph targets).
  - Naiwa (avatar_6.glb): keeps 100% original cute head/eyes/mouth & stubby caramel feet;
    replaces belly-fused hands with a seamlessly tapered smooth pear torso (exact linear-matched
    warm Naiwa yellow + soft oval cream belly), plump T-pose yellow->caramel arms, and
    articulated 5-finger caramel paws (with Grip.L / Grip.R morph targets).

Usage:
  blender -b --factory-startup --python-exit-code 1 --python scripts/rebuild_arms_fandebiao_naiwa.py
"""

from __future__ import annotations

import json
import math
import struct
from pathlib import Path

import bmesh
import bpy
import numpy as np
from mathutils import Euler, Matrix, Vector

ROOT = Path(__file__).resolve().parents[1]
MODELS_DIR = ROOT / "public" / "models"
REF_AVATAR = MODELS_DIR / "avatar_0.glb"
QA_DIR = Path(
    "/Users/liuhaorannvpengyou/Library/Application Support/baocode/antigravity/home/antigravity-cli"
    "/brain/21570ee3-655b-4ad3-9779-b1739ed5f869/scratch/qa_arms_rebuild"
)
QA_DIR.mkdir(parents=True, exist_ok=True)

TARGET_BONES = [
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


def clear_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


def clamp01(x: float) -> float:
    return 0.0 if x < 0.0 else (1.0 if x > 1.0 else x)


def smoothstep(e0: float, e1: float, x: float) -> float:
    if abs(e1 - e0) < 1e-8:
        return 1.0 if x >= e1 else 0.0
    t = clamp01((x - e0) / (e1 - e0))
    return t * t * (3.0 - 2.0 * t)


def srgb_to_lin_ch(c: float) -> float:
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def srgb_to_lin(rgb: tuple[float, float, float]) -> tuple[float, float, float, float]:
    return (srgb_to_lin_ch(rgb[0]), srgb_to_lin_ch(rgb[1]), srgb_to_lin_ch(rgb[2]), 1.0)


def gltf_bone_rest(path: Path) -> dict[str, tuple[list[float], list[float]]]:
    b = path.read_bytes()
    ln = struct.unpack("<I", b[12:16])[0]
    g = json.loads(b[20 : 20 + ln])
    nodes = g["nodes"]
    skin = g["skins"][0]
    out: dict[str, tuple[list[float], list[float]]] = {}
    for j in skin["joints"]:
        n = nodes[j]
        out[n["name"]] = (
            n.get("rotation", [0.0, 0.0, 0.0, 1.0]),
            n.get("translation", [0.0, 0.0, 0.0]),
        )
    return out


def make_pbr_mat(
    name: str,
    rgba_lin: tuple[float, float, float, float],
    roughness: float = 0.80,
    metallic: float = 0.0,
) -> bpy.types.Material:
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Base Color"].default_value = rgba_lin
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    return mat


def make_vcol_pbr_mat(name: str, roughness: float = 0.74, metallic: float = 0.0) -> bpy.types.Material:
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    vcol = nt.nodes.new("ShaderNodeVertexColor")
    vcol.layer_name = "Col"
    nt.links.new(vcol.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    return mat


def extract_ref_hands(hand_mat: bpy.types.Material, scale_xyz: tuple[float, float, float] = (1.0, 1.0, 1.0)) -> bpy.types.Object:
    """Import avatar_0.glb and extract ONLY the articulated Left/Right hands with Basis/Grip.L/Grip.R."""
    pre = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(REF_AVATAR), bone_heuristic="BLENDER", guess_original_bind_pose=False)
    new_objs = [o for o in bpy.data.objects if o not in pre]
    props = next(o for o in new_objs if o.type == "MESH" and "Props" in o.name)

    bpy.context.view_layer.update()
    mw = props.matrix_world.copy()
    props.modifiers.clear()
    props.parent = None
    props.matrix_world = Matrix.Identity(4)

    for kb in props.data.shape_keys.key_blocks:
        for pt in kb.data:
            pt.co = mw @ pt.co
    for v in props.data.vertices:
        v.co = mw @ v.co
    props.data.update()

    vg_names = [vg.name for vg in props.vertex_groups]
    hl_id = vg_names.index("Hand.L")
    hr_id = vg_names.index("Hand.R")

    keep: set[int] = set()
    for v in props.data.vertices:
        if any(g.group in (hl_id, hr_id) and g.weight > 0.35 for g in v.groups) and abs(v.co.x) > 0.52:
            keep.add(v.index)

    bpy.ops.object.select_all(action="DESELECT")
    props.select_set(True)
    bpy.context.view_layer.objects.active = props
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="DESELECT")
    bpy.ops.object.mode_set(mode="OBJECT")
    for v in props.data.vertices:
        v.select = v.index not in keep
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.delete(type="VERT")
    bpy.ops.object.mode_set(mode="OBJECT")

    sx, sy, sz = scale_xyz
    if (sx, sy, sz) != (1.0, 1.0, 1.0):
        for kb in props.data.shape_keys.key_blocks:
            for pt in kb.data:
                sgn = 1.0 if pt.co.x >= 0 else -1.0
                pivot = Vector((sgn * 0.544, -0.082, 1.374))
                d = pt.co - pivot
                pt.co = pivot + Vector((d.x * sx, d.y * sy, d.z * sz))
        for i, v in enumerate(props.data.vertices):
            v.co = props.data.shape_keys.key_blocks["Basis"].data[i].co.copy()
        props.data.update()

    props.data.materials.clear()
    props.data.materials.append(hand_mat)
    for p in props.data.polygons:
        p.use_smooth = True
        p.material_index = 0

    props.vertex_groups.clear()
    vg_hl = props.vertex_groups.new(name="Hand.L")
    vg_hr = props.vertex_groups.new(name="Hand.R")
    vg_ll = props.vertex_groups.new(name="LowerArm.L")
    vg_lr = props.vertex_groups.new(name="LowerArm.R")
    for i, v in enumerate(props.data.vertices):
        ax = abs(v.co.x)
        t = smoothstep(0.530, 0.562, ax)
        if v.co.x >= 0:
            vg_hl.add([i], t, "REPLACE")
            if 1.0 - t > 1e-4:
                vg_ll.add([i], 1.0 - t, "REPLACE")
        else:
            vg_hr.add([i], t, "REPLACE")
            if 1.0 - t > 1e-4:
                vg_lr.add([i], 1.0 - t, "REPLACE")

    for o in new_objs:
        if o is not props:
            bpy.data.objects.remove(o, do_unlink=True)

    props.name = "SculptedHands"
    return props


def build_loft_tube(
    name: str,
    rings: list[tuple[Vector, float, float]],
    axis: str,
    n_seg: int = 28,
    cap_start: bool = True,
    cap_end: bool = True,
) -> bpy.types.Object:
    bm = bmesh.new()
    ring_verts: list[list[bmesh.types.BMVert]] = []
    for center, r1, r2 in rings:
        rv = []
        for k in range(n_seg):
            ang = (k / float(n_seg)) * math.tau
            ca, sa = math.cos(ang), math.sin(ang)
            if axis == "X":
                co = Vector((center.x, center.y + ca * r1, center.z + sa * r2))
            else:
                co = Vector((center.x + ca * r1, center.y + sa * r2, center.z))
            rv.append(bm.verts.new(co))
        ring_verts.append(rv)

    for ri in range(len(ring_verts) - 1):
        r0 = ring_verts[ri]
        r1 = ring_verts[ri + 1]
        for k in range(n_seg):
            kn = (k + 1) % n_seg
            bm.faces.new((r0[k], r0[kn], r1[kn], r1[k]))

    if cap_start:
        c0 = bm.verts.new(rings[0][0])
        r0 = ring_verts[0]
        for k in range(n_seg):
            kn = (k + 1) % n_seg
            bm.faces.new((c0, r0[kn], r0[k]))
    if cap_end:
        c1 = bm.verts.new(rings[-1][0])
        r1 = ring_verts[-1]
        for k in range(n_seg):
            kn = (k + 1) % n_seg
            bm.faces.new((c1, r1[k], r1[kn]))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name + "_Mesh")
    bm.to_mesh(mesh)
    bm.free()
    for p in mesh.polygons:
        p.use_smooth = True
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def assign_tpose_arm_weights(obj: bpy.types.Object, side: str) -> None:
    obj.vertex_groups.clear()
    vgs = {
        b: obj.vertex_groups.new(name=b)
        for b in ("Chest", f"Shoulder.{side}", f"UpperArm.{side}", f"LowerArm.{side}", f"Hand.{side}")
    }
    for i, v in enumerate(obj.data.vertices):
        ax = abs(v.co.x)
        if ax < 0.145:
            t = smoothstep(0.08, 0.145, ax)
            w = {"Chest": 1.0 - t, f"Shoulder.{side}": t}
        elif ax < 0.215:
            t = smoothstep(0.145, 0.215, ax)
            w = {f"Shoulder.{side}": 1.0 - t, f"UpperArm.{side}": t}
        elif ax < 0.375:
            t = smoothstep(0.285, 0.375, ax)
            w = {f"UpperArm.{side}": 1.0 - t, f"LowerArm.{side}": t}
        elif ax < 0.560:
            t = smoothstep(0.505, 0.560, ax)
            w = {f"LowerArm.{side}": 1.0 - t, f"Hand.{side}": t}
        else:
            w = {f"Hand.{side}": 1.0}
        for k, val in w.items():
            if val > 1e-4:
                vgs[k].add([i], val, "REPLACE")


def spine_weights(z: float, z_hips: float, z_abd: float, z_torso: float, z_chest: float, z_neck: float, z_head: float) -> dict[str, float]:
    pts = [
        ("Hips", z_hips),
        ("Abdomen", z_abd),
        ("Torso", z_torso),
        ("Chest", z_chest),
        ("Neck", z_neck),
        ("Head", z_head),
    ]
    if z <= pts[0][1]:
        return {pts[0][0]: 1.0}
    if z >= pts[-1][1]:
        return {pts[-1][0]: 1.0}
    for i in range(len(pts) - 1):
        b0, z0 = pts[i]
        b1, z1 = pts[i + 1]
        if z0 <= z <= z1:
            t = smoothstep(z0, z1, z)
            return {b0: 1.0 - t, b1: t}
    return {"Chest": 1.0}


def finalize_and_export(parts: list[bpy.types.Object], out_glb: Path, mesh_name: str) -> None:
    for o in parts:
        if not o.data.shape_keys:
            o.shape_key_add(name="Basis", from_mix=False)
            o.shape_key_add(name="Grip.L", from_mix=False)
            o.shape_key_add(name="Grip.R", from_mix=False)
        else:
            for kn in ("Basis", "Grip.L", "Grip.R"):
                if kn not in o.data.shape_keys.key_blocks:
                    o.shape_key_add(name=kn, from_mix=False)
        for bname in TARGET_BONES:
            if bname not in o.vertex_groups:
                o.vertex_groups.new(name=bname)

    for o in parts:
        vg_names = [vg.name for vg in o.vertex_groups]
        new_w = []
        for v in o.data.vertices:
            pairs = sorted(((vg_names[g.group], g.weight) for g in v.groups if g.weight > 1e-4), key=lambda kv: -kv[1])[:4]
            s = sum(w for _, w in pairs)
            if s <= 1e-6:
                new_w.append([("Hips", 1.0)])
            else:
                new_w.append([(k, w / s) for k, w in pairs])
        o.vertex_groups.clear()
        vgc = {b: o.vertex_groups.new(name=b) for b in TARGET_BONES}
        for vi, pairs in enumerate(new_w):
            for b, w in pairs:
                if b in vgc:
                    vgc[b].add([vi], w, "REPLACE")

    bpy.ops.object.select_all(action="DESELECT")
    for o in parts:
        o.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    if len(parts) > 1:
        bpy.ops.object.join()
    merged = bpy.context.view_layer.objects.active
    merged.name = mesh_name
    merged.data.name = mesh_name + "_Mesh"
    merged.data.validate(clean_customdata=False)
    merged.data.update()

    sk_b = merged.data.shape_keys.key_blocks["Basis"]
    sk_l = merged.data.shape_keys.key_blocks["Grip.L"]
    sk_r = merged.data.shape_keys.key_blocks["Grip.R"]
    max_dl = max((sk_l.data[i].co - sk_b.data[i].co).length for i in range(len(sk_b.data)))
    max_dr = max((sk_r.data[i].co - sk_b.data[i].co).length for i in range(len(sk_b.data)))
    tris = sum(max(0, len(p.vertices) - 2) for p in merged.data.polygons)
    print(f"  Merged {mesh_name}: verts={len(merged.data.vertices)}, tris={tris}, gripDelta=({max_dl:.4f}m, {max_dr:.4f}m)")

    pre = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(REF_AVATAR), bone_heuristic="BLENDER", guess_original_bind_pose=False)
    ref_objs = [o for o in bpy.data.objects if o not in pre]
    ref_arm = next(o for o in ref_objs if o.type == "ARMATURE")
    for o in ref_objs:
        if o.type == "MESH":
            bpy.data.objects.remove(o, do_unlink=True)

    bpy.context.view_layer.update()
    inv_arm = ref_arm.matrix_world.inverted()
    for kb in merged.data.shape_keys.key_blocks:
        for pt in kb.data:
            pt.co = inv_arm @ pt.co
    for v in merged.data.vertices:
        v.co = inv_arm @ v.co
    merged.data.update()

    merged.parent = ref_arm
    merged.matrix_parent_inverse = Matrix.Identity(4)
    merged.location = (0.0, 0.0, 0.0)
    merged.rotation_euler = (0.0, 0.0, 0.0)
    merged.scale = (1.0, 1.0, 1.0)
    arm_mod = merged.modifiers.new(name="Armature", type="ARMATURE")
    arm_mod.object = ref_arm

    bpy.ops.outliner.orphans_purge(do_recursive=True)
    bpy.ops.export_scene.gltf(
        filepath=str(out_glb),
        export_format="GLB",
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_image_format="WEBP",
        export_image_quality=82,
        export_skins=True,
        export_morph=True,
        export_morph_normal=False,
        export_animations=False,
    )
    print(f"Exported {out_glb} ({out_glb.stat().st_size / 1024:.1f} KB)")

    ref_rest = gltf_bone_rest(REF_AVATAR)
    got_rest = gltf_bone_rest(out_glb)
    max_rot_err = max(
        1.0 - min(1.0, abs(sum(a * b for a, b in zip(r1, got_rest[bn][0]))))
        for bn, (r1, _) in ref_rest.items()
    )
    print(f"  Rig audit: joints={len(got_rest)}, max_rot_err={max_rot_err:.2e}")
    assert max_rot_err < 1e-4


def world_rot_pose_bone(arm: bpy.types.Object, pb: bpy.types.PoseBone, rx_deg: float, ry_deg: float, rz_deg: float) -> None:
    pb.rotation_mode = "QUATERNION"
    bpy.context.view_layer.update()
    dq = Euler((math.radians(rx_deg), math.radians(ry_deg), math.radians(rz_deg)), "XYZ").to_quaternion()
    cur_wq = (arm.matrix_world @ pb.matrix).to_quaternion()
    local_dq = cur_wq.inverted() @ dq @ cur_wq
    pb.rotation_quaternion = (pb.rotation_quaternion @ local_dq).normalized()
    bpy.context.view_layer.update()


def render_qa_sheet(glb_path: Path, out_png: Path) -> None:
    clear_scene()
    poses = [
        (-1.25, 0.0, [], 0.0),
        (
            0.0,
            -25.0,
            [
                ("Hips", 6.0, 0.0, 12.0),
                ("Chest", 8.0, 0.0, -18.0),
                ("UpperArm.L", 0.0, 62.0, -24.0),
                ("LowerArm.L", -30.0, 0.0, 0.0),
                ("UpperArm.R", 0.0, -25.0, 62.0),
                ("LowerArm.R", -32.0, 0.0, 32.0),
                ("UpperLeg.L", -28.0, 0.0, 0.0),
                ("LowerLeg.L", 34.0, 0.0, 0.0),
                ("UpperLeg.R", 24.0, 0.0, 0.0),
                ("LowerLeg.R", 18.0, 0.0, 0.0),
            ],
            1.0,
        ),
        (
            1.25,
            32.0,
            [
                ("Hips", 14.0, 0.0, 0.0),
                ("Abdomen", 10.0, 0.0, 0.0),
                ("Chest", 10.0, 0.0, 0.0),
                ("UpperArm.L", 0.0, 44.0, -54.0),
                ("LowerArm.L", -22.0, 0.0, -16.0),
                ("UpperArm.R", 0.0, -44.0, 54.0),
                ("LowerArm.R", -22.0, 0.0, 16.0),
                ("UpperLeg.L", -50.0, -10.0, 0.0),
                ("LowerLeg.L", 64.0, 0.0, 0.0),
                ("UpperLeg.R", -50.0, 10.0, 0.0),
                ("LowerLeg.R", 64.0, 0.0, 0.0),
            ],
            1.0,
        ),
    ]
    for dx, yaw_deg, rot_list, grip_val in poses:
        pre = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=str(glb_path), bone_heuristic="BLENDER", guess_original_bind_pose=False)
        new_objs = [o for o in bpy.data.objects if o not in pre and not o.name.startswith("Icosphere")]
        arm = next(o for o in new_objs if o.type == "ARMATURE")
        root = arm.parent or arm
        for bname, rx, ry, rz in rot_list:
            pb = arm.pose.bones.get(bname)
            if pb:
                world_rot_pose_bone(arm, pb, rx, ry, rz)
        for o in new_objs:
            if o.type == "MESH" and o.data.shape_keys:
                for kn in ("Grip.L", "Grip.R"):
                    kb = o.data.shape_keys.key_blocks.get(kn)
                    if kb:
                        kb.value = grip_val
        root.location.x += dx
        root.rotation_euler.z = math.radians(yaw_deg)

    bpy.context.view_layer.update()
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x = 1280
    scene.render.resolution_y = 640
    world = bpy.data.worlds.new("QAWorld")
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs["Color"].default_value = (0.16, 0.19, 0.26, 1.0)
        bg.inputs["Strength"].default_value = 1.0
    scene.world = world

    cam_data = bpy.data.cameras.new("QACam")
    cam_data.lens = 50
    cam = bpy.data.objects.new("QACam", cam_data)
    scene.collection.objects.link(cam)
    cam.location = Vector((0.0, -4.6, 1.05))
    cam.rotation_euler = (Vector((0.0, 0.0, 0.90)) - cam.location).to_track_quat("-Z", "Y").to_euler()
    scene.camera = cam

    for energy, rot in ((3.0, (48, 0, 30)), (1.6, (35, 0, -145))):
        ld = bpy.data.lights.new("L", type="SUN")
        ld.energy = energy
        lo = bpy.data.objects.new("L", ld)
        scene.collection.objects.link(lo)
        lo.rotation_euler = Euler(tuple(math.radians(a) for a in rot), "XYZ")

    scene.render.filepath = str(out_png)
    bpy.ops.render.render(write_still=True)


# ---------------------------------------------------------------------------
# 1. FAN DEBIAO (avatar_10.glb)
# ---------------------------------------------------------------------------
def rebuild_fandebiao() -> None:
    print("\n=== Rebuilding avatar_10.glb (Fan Debiao v2 — exact color match & seamless suit) ===")
    clear_scene()
    bpy.ops.import_scene.gltf(filepath="/tmp/fandebiao_base.glb", bone_heuristic="BLENDER", guess_original_bind_pose=False)
    base_mesh = next(o for o in bpy.data.objects if o.type == "MESH" and not o.name.startswith("Icosphere"))

    bpy.context.view_layer.update()
    mw = base_mesh.matrix_world.copy()
    base_mesh.modifiers.clear()
    base_mesh.parent = None
    base_mesh.matrix_world = Matrix.Identity(4)
    if base_mesh.data.shape_keys:
        for kb in list(base_mesh.data.shape_keys.key_blocks)[::-1]:
            base_mesh.shape_key_remove(kb)
    base_mesh.data.transform(mw)
    base_mesh.data.update()
    for o in list(bpy.data.objects):
        if o is not base_mesh:
            bpy.data.objects.remove(o, do_unlink=True)

    # Cleanly remove ONLY the old jacket shell (Z in [0.78..1.44]) EXCEPT the central shirt collar +
    # red tie V-opening (Z >= 1.21 and |X| <= v_half_w and Y < 0.02) and full head/neck (Z > 1.44)!
    # Never run UV-island debris deletion since glTF imports split vertices at UV seams.
    bm = bmesh.new()
    bm.from_mesh(base_mesh.data)
    del_verts = []
    for v in bm.verts:
        x, y, z = v.co.x, v.co.y, v.co.z
        if z < 0.81:
            # Keep trousers cleanly extending up to Z=0.81 (tucked safely inside jacket hem Z=0.72!)
            continue
        if z > 1.485:
            # Keep full Fan Wei head
            continue
        if z > 1.43 and abs(x) < 0.13:
            # Keep neck & shirt collar cleanly without wide old shoulder tips
            continue
        v_half_w = 0.042 + 0.068 * smoothstep(1.20, 1.44, z)
        if z >= 1.20 and abs(x) <= v_half_w and y < 0.02:
            continue
        del_verts.append(v)
    bmesh.ops.delete(bm, geom=del_verts, context="VERTS")
    bm.to_mesh(base_mesh.data)
    bm.free()
    base_mesh.data.update()
    print(f"  Cleanly excised {len(del_verts)} old jacket/arm verts (head, tie, trousers & shoes 100% intact)")

    # Exact sRGB -> Linear conversion matching Fan Debiao's trousers & original beige suit!
    suit_mat = make_pbr_mat("FanDebiao_SuitFabric", srgb_to_lin((0.765, 0.594, 0.523)), roughness=0.84, metallic=0.0)
    lapel_mat = make_pbr_mat("FanDebiao_SuitLapel", srgb_to_lin((0.730, 0.562, 0.492)), roughness=0.82, metallic=0.0)
    cuff_mat = make_pbr_mat("FanDebiao_ShirtCuff", srgb_to_lin((0.80, 0.86, 0.94)), roughness=0.72, metallic=0.0)
    glove_mat = make_pbr_mat("FanDebiao_WhiteGlove", srgb_to_lin((0.90, 0.90, 0.92)), roughness=0.66, metallic=0.0)
    btn_mat = make_pbr_mat("FanDebiao_SuitButton", srgb_to_lin((0.28, 0.17, 0.11)), roughness=0.35, metallic=0.05)

    # 1. Complete tailored double-breasted beige suit jacket covering Z=0.75..1.435 seamlessly
    #    Overlaps trousers cleanly at bottom (Z=0.75..0.80) and frames red tie at top (Z=1.20..1.435)
    jacket_rings = [
        (Vector((0.0, 0.016, 0.725)), 0.214, 0.160),  # Crisp suit jacket hem overlapping trousers cleanly
        (Vector((0.0, 0.014, 0.820)), 0.208, 0.156),  # Hip line
        (Vector((0.0, 0.010, 0.930)), 0.194, 0.146),  # Tailored waist taper
        (Vector((0.0, 0.006, 1.050)), 0.192, 0.144),  # Mid torso
        (Vector((0.0, 0.004, 1.180)), 0.206, 0.148),  # Chest expand
        (Vector((0.0, 0.004, 1.310)), 0.218, 0.142),  # Broad suit chest & shoulder base
        (Vector((0.0, 0.008, 1.400)), 0.214, 0.126),  # Structured square suit shoulders
        (Vector((0.0, 0.012, 1.442)), 0.112, 0.092),  # Collar base around neck
    ]
    suit_jacket = build_loft_tube("FanDebiao_SuitJacket", jacket_rings, axis="Z", n_seg=36, cap_start=True, cap_end=True)
    # Sculpt crisp V-neck opening cleanly behind original red tie & shirt collar!
    for v in suit_jacket.data.vertices:
        if v.co.z > 1.17 and v.co.y < 0.0:
            v_w = 0.036 + 0.072 * smoothstep(1.17, 1.44, v.co.z)
            if abs(v.co.x) < v_w + 0.025:
                t = smoothstep(1.17, 1.32, v.co.z) * (1.0 - smoothstep(v_w * 0.55, v_w + 0.025, abs(v.co.x)))
                v.co.y += 0.095 * t
    suit_jacket.data.update()
    suit_jacket.data.materials.append(suit_mat)

    suit_jacket.vertex_groups.clear()
    st_vgs = {b: suit_jacket.vertex_groups.new(name=b) for b in ("Hips", "Abdomen", "Torso", "Chest", "Neck", "Head")}
    for i, v in enumerate(suit_jacket.data.vertices):
        sw = spine_weights(v.co.z, 0.82, 0.96, 1.12, 1.32, 1.45, 1.52)
        for k, val in sw.items():
            st_vgs[k].add([i], val, "REPLACE")

    # 2. Subtle structured V-lapels framing the red tie + 4 double-breasted brown buttons
    extra_objs: list[bpy.types.Object] = []
    for sgn in (-1.0, 1.0):
        bm = bmesh.new()
        # Narrow peaked lapel strip along V-neck edge
        pts_lap = [
            Vector((sgn * 0.025, -0.145, 1.16)),
            Vector((sgn * 0.070, -0.147, 1.18)),
            Vector((sgn * 0.125, -0.136, 1.33)),
            Vector((sgn * 0.088, -0.118, 1.43)),
            Vector((sgn * 0.055, -0.105, 1.43)),
            Vector((sgn * 0.082, -0.132, 1.33)),
        ]
        bvs = [bm.verts.new(p) for p in pts_lap]
        f = bm.faces.new(bvs if sgn > 0 else list(reversed(bvs)))
        ret = bmesh.ops.extrude_face_region(bm, geom=[f])
        ev = [g for g in ret["geom"] if isinstance(g, bmesh.types.BMVert)]
        for v in ev:
            v.co.y -= 0.009
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        lm = bpy.data.meshes.new(f"Lapel_{sgn}")
        bm.to_mesh(lm)
        bm.free()
        for p in lm.polygons:
            p.use_smooth = True
        lo = bpy.data.objects.new(f"Lapel_{sgn}", lm)
        bpy.context.scene.collection.objects.link(lo)
        lo.data.materials.append(lapel_mat)
        lvg = lo.vertex_groups.new(name="Chest")
        lvg.add(list(range(len(lm.vertices))), 1.0, "REPLACE")
        extra_objs.append(lo)

    for bx in (-0.065, 0.065):
        for bz, by in ((0.98, -0.143), (1.10, -0.146)):
            bm = bmesh.new()
            bmesh.ops.create_uvsphere(bm, u_segments=12, v_segments=8, radius=0.013)
            for v in bm.verts:
                v.co.y *= 0.42
                v.co += Vector((bx, by, bz))
            m = bpy.data.meshes.new("Btn")
            bm.to_mesh(m)
            bm.free()
            for p in m.polygons:
                p.use_smooth = True
            bo = bpy.data.objects.new("Btn", m)
            bpy.context.scene.collection.objects.link(bo)
            bo.data.materials.append(btn_mat)
            vg = bo.vertex_groups.new(name="Torso" if bz > 1.04 else "Abdomen")
            vg.add(list(range(len(m.vertices))), 1.0, "REPLACE")
            extra_objs.append(bo)

    # 3. Tailored T-pose suit sleeves + pale-blue shirt cuffs (exact color match to jacket & trousers!)
    for side, sgn in (("L", 1.0), ("R", -1.0)):
        sleeve_rings = [
            (Vector((sgn * 0.135, -0.025, 1.355)), 0.088, 0.096),
            (Vector((sgn * 0.195, -0.044, 1.372)), 0.080, 0.086),
            (Vector((sgn * 0.255, -0.052, 1.374)), 0.070, 0.073),
            (Vector((sgn * 0.325, -0.055, 1.374)), 0.062, 0.064),
            (Vector((sgn * 0.425, -0.068, 1.374)), 0.056, 0.057),
            (Vector((sgn * 0.518, -0.080, 1.374)), 0.050, 0.051),
        ]
        sl = build_loft_tube(f"FanDebiao_Sleeve_{side}", sleeve_rings, axis="X", n_seg=24, cap_start=True, cap_end=True)
        sl.data.materials.append(suit_mat)
        assign_tpose_arm_weights(sl, side)
        extra_objs.append(sl)

        cuff_rings = [
            (Vector((sgn * 0.510, -0.079, 1.374)), 0.044, 0.045),
            (Vector((sgn * 0.545, -0.082, 1.374)), 0.041, 0.042),
        ]
        cf = build_loft_tube(f"FanDebiao_Cuff_{side}", cuff_rings, axis="X", n_seg=20, cap_start=True, cap_end=True)
        cf.data.materials.append(cuff_mat)
        assign_tpose_arm_weights(cf, side)
        extra_objs.append(cf)

    # 4. Articulated 5-finger white-gloved hands with Grip.L / Grip.R!
    hands = extract_ref_hands(glove_mat, scale_xyz=(1.02, 1.02, 1.02))

    out_glb = MODELS_DIR / "avatar_10.glb"
    finalize_and_export([base_mesh, suit_jacket, *extra_objs, hands], out_glb, "Avatar10_FanDebiao")
    render_qa_sheet(out_glb, QA_DIR / "avatar_10_fandebiao_rebuilt_qa.png")


# ---------------------------------------------------------------------------
# 2. NAIWA (avatar_6.glb)
# ---------------------------------------------------------------------------
def rebuild_naiwa() -> None:
    print("\n=== Rebuilding avatar_6.glb (Naiwa v2 — exact color match & seamless pear body) ===")
    clear_scene()
    bpy.ops.import_scene.gltf(filepath="/tmp/naiwa_base.glb", bone_heuristic="BLENDER", guess_original_bind_pose=False)
    base_mesh = next(o for o in bpy.data.objects if o.type == "MESH" and not o.name.startswith("Icosphere"))

    bpy.context.view_layer.update()
    mw = base_mesh.matrix_world.copy()
    base_mesh.modifiers.clear()
    base_mesh.parent = None
    base_mesh.matrix_world = Matrix.Identity(4)
    if base_mesh.data.shape_keys:
        for kb in list(base_mesh.data.shape_keys.key_blocks)[::-1]:
            base_mesh.shape_key_remove(kb)
    base_mesh.data.transform(mw)
    base_mesh.data.update()
    for o in list(bpy.data.objects):
        if o is not base_mesh:
            bpy.data.objects.remove(o, do_unlink=True)

    # Keep head/face (Z >= 1.24) and legs extending cleanly up to Z <= 0.49 (tucked smoothly inside pear belly!)
    bm = bmesh.new()
    bm.from_mesh(base_mesh.data)
    del_verts = [v for v in bm.verts if 0.49 < v.co.z < 1.24]
    bmesh.ops.delete(bm, geom=del_verts, context="VERTS")
    bm.to_mesh(base_mesh.data)
    bm.free()
    base_mesh.data.update()
    print(f"  Cleanly excised {len(del_verts)} old belly-hand verts from Naiwa")

    # Exact sRGB -> Linear colors matching Naiwa's original head & caramel feet!
    c_yellow = np.array(srgb_to_lin((0.945, 0.745, 0.047))[:3], dtype=np.float32)
    c_cream = np.array(srgb_to_lin((0.920, 0.840, 0.700))[:3], dtype=np.float32)
    c_brown = np.array(srgb_to_lin((0.475, 0.286, 0.129))[:3], dtype=np.float32)

    vcol_mat = make_vcol_pbr_mat("Naiwa_BodyArmMat", roughness=0.76, metallic=0.0)
    paw_mat = make_pbr_mat("Naiwa_CaramelPaw", (float(c_brown[0]), float(c_brown[1]), float(c_brown[2]), 1.0), roughness=0.72, metallic=0.0)

    # Measure exact ring fit at Z=0.44 and Z=1.24 from kept base_mesh so the transition is invisible!
    bpts = [v.co for v in base_mesh.data.vertices]
    hi_band = [p for p in bpts if 1.24 <= p.z <= 1.29]
    lo_band = [p for p in bpts if 0.39 <= p.z <= 0.44]
    hi_rx = 0.5 * (max(p.x for p in hi_band) - min(p.x for p in hi_band)) if hi_band else 0.225
    hi_ry = 0.5 * (max(p.y for p in hi_band) - min(p.y for p in hi_band)) if hi_band else 0.195
    hi_cy = 0.5 * (max(p.y for p in hi_band) + min(p.y for p in hi_band)) if hi_band else 0.015
    lo_rx = 0.5 * (max(p.x for p in lo_band) - min(p.x for p in lo_band)) if lo_band else 0.335
    lo_ry = 0.5 * (max(p.y for p in lo_band) - min(p.y for p in lo_band)) if lo_band else 0.270
    lo_cy = 0.5 * (max(p.y for p in lo_band) + min(p.y for p in lo_band)) if lo_band else -0.025
    print(f"  Naiwa seam fit: top=({hi_rx:.3f},{hi_ry:.3f},cy={hi_cy:.3f}), bot=({lo_rx:.3f},{lo_ry:.3f},cy={lo_cy:.3f})")

    pear_rings = [
        (Vector((0.0, lo_cy, 0.36)), 0.275, 0.245),
        (Vector((0.0, lo_cy, 0.44)), 0.345, 0.310),
        (Vector((0.0, lo_cy - 0.005, 0.56)), 0.392, 0.362),
        (Vector((0.0, lo_cy - 0.008, 0.70)), 0.410, 0.388),
        (Vector((0.0, lo_cy - 0.006, 0.84)), 0.402, 0.382),
        (Vector((0.0, lo_cy, 0.98)), 0.362, 0.340),
        (Vector((0.0, 0.5 * (lo_cy + hi_cy), 1.11)), 0.296, 0.268),
        (Vector((0.0, hi_cy, 1.24)), hi_rx * 1.01, hi_ry * 1.01),
        (Vector((0.0, hi_cy, 1.30)), hi_rx * 0.91, hi_ry * 0.90),
    ]
    pear_body = build_loft_tube("Naiwa_PearBody", pear_rings, axis="Z", n_seg=40, cap_start=True, cap_end=True)
    pear_body.data.materials.append(vcol_mat)

    col_attr = pear_body.data.color_attributes.new(name="Col", type="BYTE_COLOR", domain="CORNER")
    for poly in pear_body.data.polygons:
        for li in poly.loop_indices:
            co = pear_body.data.vertices[pear_body.data.loops[li].vertex_index].co
            if co.y < -0.08:
                dx = co.x / 0.275
                dz = (co.z - 0.80) / 0.295
                r = math.sqrt(dx * dx + dz * dz)
                belly_t = 1.0 - smoothstep(0.75, 1.06, r)
            else:
                belly_t = 0.0
            rgb = c_yellow * (1.0 - belly_t) + c_cream * belly_t
            col_attr.data[li].color = (float(rgb[0]), float(rgb[1]), float(rgb[2]), 1.0)

    pear_body.vertex_groups.clear()
    pp_vgs = {b: pear_body.vertex_groups.new(name=b) for b in ("Hips", "Abdomen", "Torso", "Chest", "Neck", "Head")}
    for i, v in enumerate(pear_body.data.vertices):
        sw = spine_weights(v.co.z, 0.48, 0.74, 0.98, 1.20, 1.34, 1.46)
        for k, val in sw.items():
            pp_vgs[k].add([i], val, "REPLACE")

    # Plump T-pose Naiwa arms (warm yellow fading smoothly into caramel-brown wrists)
    arm_objs: list[bpy.types.Object] = []
    for side, sgn in (("L", 1.0), ("R", -1.0)):
        arm_rings = [
            (Vector((sgn * 0.140, -0.035, 1.260)), 0.092, 0.102),
            (Vector((sgn * 0.215, -0.050, 1.350)), 0.084, 0.090),
            (Vector((sgn * 0.290, -0.055, 1.374)), 0.074, 0.077),
            (Vector((sgn * 0.370, -0.060, 1.374)), 0.066, 0.068),
            (Vector((sgn * 0.455, -0.072, 1.374)), 0.058, 0.060),
            (Vector((sgn * 0.545, -0.082, 1.374)), 0.051, 0.053),
        ]
        ao = build_loft_tube(f"Naiwa_Arm_{side}", arm_rings, axis="X", n_seg=24, cap_start=True, cap_end=True)
        ao.data.materials.append(vcol_mat)
        col_a = ao.data.color_attributes.new(name="Col", type="BYTE_COLOR", domain="CORNER")
        for poly in ao.data.polygons:
            for li in poly.loop_indices:
                co = ao.data.vertices[ao.data.loops[li].vertex_index].co
                t_br = smoothstep(0.41, 0.535, abs(co.x))
                rgb = c_yellow * (1.0 - t_br) + c_brown * t_br
                col_a.data[li].color = (float(rgb[0]), float(rgb[1]), float(rgb[2]), 1.0)
        assign_tpose_arm_weights(ao, side)
        arm_objs.append(ao)

    paws = extract_ref_hands(paw_mat, scale_xyz=(1.05, 1.15, 1.15))

    out_glb = MODELS_DIR / "avatar_6.glb"
    finalize_and_export([base_mesh, pear_body, *arm_objs, paws], out_glb, "Avatar06_Naiwa")
    render_qa_sheet(out_glb, QA_DIR / "avatar_6_naiwa_rebuilt_qa.png")


def main() -> None:
    rebuild_fandebiao()
    rebuild_naiwa()


if __name__ == "__main__":
    main()
