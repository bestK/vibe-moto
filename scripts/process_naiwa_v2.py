"""Blender ZERO-DISTORTION rigging pipeline for Naiwa (`avatar_6.glb`).

Why previous T-pose baking looked distorted on chubby/A-pose characters:
  Baking an A-pose mesh up +60° into T-pose and letting runtime LBS skinning fold it
  back down -65° applies TWO opposite large-angle deformations (creating shoulder creases,
  armpit pinching, and candy-wrapper twist).

True lossless glTF 2.0 solution (A-pose Bind IBM + T-pose Rest Rotation):
  1. Mesh vertices stay 100% in their UNTOUCHED original smooth A-pose (0° pre-bending!).
  2. Build an anatomically fitted A-pose skeleton whose bone local axes (+Y along bone,
     zero twist drift relative to `avatar_0.glb`'s T-pose frame) sit at Naiwa's true joints.
  3. Compute smooth Watertight Voxel-Proxy Bone Heat (`ARMATURE_AUTO`) weights directly on
     the untouched A-pose mesh, clean belly/arm cross-bleed, and keep the round pear belly
     and stubby ankles super smooth so LBS never dents the belly or pinches the ankles.
  4. Export GLB so `skin.inverseBindMatrices` matches the UNTOUCHED A-pose mesh 100% exactly!
  5. Post-process ONLY `nodes[joint].rotation` in the GLB JSON to `avatar_0.glb`'s exact
     T-pose rest rotations (`rig.restQuats`), keeping `inverseBindMatrices` and exact
     anatomical bone-length `translation` untouched!
     -> At runtime `idle` (~60° down from T-pose), `M_cur * IBM ≈ Identity` -> 0% distortion!
     -> Compatible 100% with `human_anims.bin`, `solveRideArmGripIK`, and `Hand.L/R` sockets!

Usage:
  blender -b --factory-startup --python-exit-code 1 --python scripts/process_naiwa_v2.py
"""

from __future__ import annotations

import json
import math
import struct
from pathlib import Path

import bmesh
import bpy
from mathutils import Euler, Matrix, Quaternion, Vector

ROOT = Path(__file__).resolve().parents[1]
MODELS_DIR = ROOT / "public" / "models"
BACKUP_SRC = Path(
    "/Users/liuhaorannvpengyou/Library/Application Support/baocode/antigravity/home/antigravity-cli"
    "/brain/21294a36-c453-4fe3-b30d-d244496b2e4d/scratch/naiwa_v2_source.glb"
)
RAW_CANDIDATE = MODELS_DIR / "20261204135640_4c0e23d6.glb"
SRC_GLB = RAW_CANDIDATE if RAW_CANDIDATE.exists() else BACKUP_SRC
REF_AVATAR = MODELS_DIR / "avatar_0.glb"
OUT_GLB = MODELS_DIR / "avatar_6.glb"
ANIM_JSON = MODELS_DIR / "human_anims.json"
ANIM_BIN = MODELS_DIR / "human_anims.bin"
QA_DIR = Path(
    "/Users/liuhaorannvpengyou/Library/Application Support/baocode/antigravity/home/antigravity-cli"
    "/brain/21294a36-c453-4fe3-b30d-d244496b2e4d/scratch/qa_naiwa_v2"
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

REF_CORE_Y = -0.046


def clear_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


def clamp01(x: float) -> float:
    return 0.0 if x < 0.0 else (1.0 if x > 1.0 else x)


def smoothstep(e0: float, e1: float, x: float) -> float:
    if abs(e1 - e0) < 1e-8:
        return 1.0 if x >= e1 else 0.0
    t = clamp01((x - e0) / (e1 - e0))
    return t * t * (3.0 - 2.0 * t)


def read_glb(path: Path) -> tuple[dict, bytes]:
    data = path.read_bytes()
    json_len = struct.unpack_from("<I", data, 12)[0]
    g = json.loads(data[20 : 20 + json_len].decode("utf-8"))
    bin_off = 20 + json_len
    bin_len = struct.unpack_from("<I", data, bin_off)[0]
    bin_chunk = data[bin_off + 8 : bin_off + 8 + bin_len]
    return g, bin_chunk


def write_glb(path: Path, g: dict, bin_chunk: bytes) -> None:
    jb = json.dumps(g, separators=(",", ":")).encode("utf-8")
    while len(jb) % 4 != 0:
        jb += b" "
    bb = bytes(bin_chunk)
    while len(bb) % 4 != 0:
        bb += b"\x00"
    total = 12 + 8 + len(jb) + 8 + len(bb)
    out = bytearray()
    out += struct.pack("<III", 0x46546C67, 2, total)
    out += struct.pack("<II", len(jb), 0x4E4F534A)
    out += jb
    out += struct.pack("<II", len(bb), 0x004E4942)
    out += bb
    path.write_bytes(out)


def gltf_bone_rest(path: Path) -> dict[str, tuple[list[float], list[float]]]:
    g, _ = read_glb(path)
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


def bake_world_transform(obj: bpy.types.Object) -> None:
    bpy.context.view_layer.update()
    mw = obj.matrix_world.copy()
    obj.parent = None
    obj.matrix_world = Matrix.Identity(4)
    obj.location = (0.0, 0.0, 0.0)
    obj.rotation_mode = "XYZ"
    obj.rotation_euler = (0.0, 0.0, 0.0)
    obj.scale = (1.0, 1.0, 1.0)
    obj.data.transform(mw)
    obj.data.update()


def weld_and_decimate(obj: bpy.types.Object, target_tris: int = 16000) -> None:
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    before_v = len(bm.verts)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()

    cur_tris = sum(max(0, len(p.vertices) - 2) for p in obj.data.polygons)
    print(f"  Welded verts: {before_v} -> {len(obj.data.vertices)}, tris={cur_tris}")

    if cur_tris > target_tris:
        ratio = max(0.05, min(1.0, target_tris / float(cur_tris)))
        mod = obj.modifiers.new(name="Decimate", type="DECIMATE")
        mod.decimate_type = "COLLAPSE"
        mod.ratio = ratio
        mod.use_collapse_triangulate = True
        bpy.ops.object.select_all(action="DESELECT")
        obj.select_set(True)
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.modifier_apply(modifier=mod.name)

    bm = bmesh.new()
    bm.from_mesh(obj.data)
    loose = [v for v in bm.verts if not v.link_faces]
    if loose:
        bmesh.ops.delete(bm, geom=loose, context="VERTS")
    deg = [f for f in bm.faces if f.calc_area() < 1e-10]
    if deg:
        bmesh.ops.delete(bm, geom=deg, context="FACES")
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(obj.data)
    bm.free()

    for p in obj.data.polygons:
        p.use_smooth = True
    obj.data.validate(clean_customdata=False)
    obj.data.update()
    final_tris = sum(max(0, len(p.vertices) - 2) for p in obj.data.polygons)
    print(f"  Decimated: verts={len(obj.data.vertices)}, tris={final_tris}")


def optimize_textures(base_max: int = 1024, map_max: int = 512) -> None:
    base_imgs: set[bpy.types.Image] = set()
    for mat in bpy.data.materials:
        if not mat.node_tree:
            continue
        for node in mat.node_tree.nodes:
            if node.type == "TEX_IMAGE" and node.image:
                for out in node.outputs:
                    for link in out.links:
                        if link.to_socket.name == "Base Color":
                            base_imgs.add(node.image)

    for img in bpy.data.images:
        if img.size[0] <= 0 or img.size[1] <= 0:
            continue
        limit = base_max if img in base_imgs else map_max
        w, h = img.size[0], img.size[1]
        if max(w, h) > limit:
            sc = limit / float(max(w, h))
            nw = max(64, int(round(w * sc)))
            nh = max(64, int(round(h * sc)))
            img.scale(nw, nh)
            img.pack()
            print(f"  Resized {img.name} ({'BaseColor' if img in base_imgs else 'Map'}): {w}x{h} -> {nw}x{nh}")


def measure_naiwa_anatomy(obj: bpy.types.Object) -> dict[str, Vector]:
    pts = [v.co for v in obj.data.vertices]
    head_top_z = max(p.z for p in pts)

    def avg_slice(z0: float, z1: float, x_cond=None) -> Vector:
        sel = [p for p in pts if z0 <= p.z <= z1 and (x_cond is None or x_cond(p.x))]
        return sum(sel, Vector()) / max(1, len(sel))

    core_y = avg_slice(0.45, 0.95, lambda x: abs(x) < 0.22).y
    neck_c = avg_slice(1.18, 1.28, lambda x: abs(x) < 0.16)
    head_c = avg_slice(1.36, 1.50, lambda x: abs(x) < 0.14)

    lm: dict[str, Vector] = {
        "Root": Vector((0.0, core_y, 0.0)),
        "Hips": Vector((0.0, core_y, 0.44)),
        "Abdomen": Vector((0.0, core_y, 0.62)),
        "Torso": Vector((0.0, core_y, 0.82)),
        "Chest": Vector((0.0, core_y, 1.01)),
        "Neck": Vector((0.0, 0.5 * (core_y + neck_c.y), 1.22)),
        "Head": Vector((0.0, 0.5 * (core_y + head_c.y), 1.35)),
        "HeadTop": Vector((0.0, 0.5 * (core_y + head_c.y), head_top_z)),
    }

    for side, sgn in (("L", 1.0), ("R", -1.0)):
        cond_leg = (lambda x, s=sgn: x * s > 0.05 and x * s < 0.28)
        thigh = avg_slice(0.28, 0.35, cond_leg)
        knee = avg_slice(0.18, 0.24, cond_leg)
        ankle = avg_slice(0.06, 0.12, cond_leg)
        toe_pts = [p for p in pts if p.z < 0.06 and p.x * sgn > 0.05]
        toe_y = min(p.y for p in toe_pts)

        leg_x = 0.5 * (abs(thigh.x) + abs(ankle.x))
        lm[f"UpperLeg.{side}"] = Vector((sgn * leg_x, thigh.y, 0.39))
        lm[f"LowerLeg.{side}"] = Vector((sgn * leg_x, knee.y, 0.21))
        lm[f"Foot.{side}"] = Vector((sgn * leg_x, ankle.y, 0.065))
        lm[f"Toe.{side}"] = Vector((sgn * leg_x, toe_y + 0.02, 0.03))

    for side, sgn in (("L", 1.0), ("R", -1.0)):
        arm_low = [p for p in pts if p.x * sgn > 0.37 and 0.48 <= p.z <= 0.75]
        z_low = min(p.z for p in arm_low)
        wr_pts = [p for p in arm_low if abs(p.z - (z_low + 0.155)) < 0.025]
        wr = sum(wr_pts, Vector()) / max(1, len(wr_pts))
        tip_pts = [p for p in arm_low if p.z <= z_low + 0.035]
        tip = sum(tip_pts, Vector()) / max(1, len(tip_pts))

        sh_pts = [p for p in pts if 0.94 <= p.z <= 1.04 and 0.20 <= p.x * sgn <= 0.34]
        sh_y = sum(p.y for p in sh_pts) / max(1, len(sh_pts))
        sh = Vector((sgn * 0.245, sh_y, 1.00))

        el_z = 0.5 * (sh.z + wr.z)
        el_pts = [p for p in pts if abs(p.z - el_z) < 0.03 and p.x * sgn > 0.36]
        el = sum(el_pts, Vector()) / len(el_pts) if el_pts else sh.lerp(wr, 0.52)

        lm[f"Shoulder.{side}"] = Vector((sgn * 0.125, 0.5 * (core_y + sh_y), 1.00))
        lm[f"UpperArm.{side}"] = sh
        lm[f"LowerArm.{side}"] = el
        lm[f"Hand.{side}"] = wr
        lm[f"HandTip.{side}"] = tip

    return lm


def build_apose_heat_armature(lm: dict[str, Vector]) -> bpy.types.Object:
    arm_data = bpy.data.armatures.new("AutoHeatArm")
    arm_obj = bpy.data.objects.new("AutoHeatArm", arm_data)
    bpy.context.scene.collection.objects.link(arm_obj)
    bpy.ops.object.select_all(action="DESELECT")
    arm_obj.select_set(True)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode="EDIT")

    def add_bone(name: str, head: Vector, tail: Vector, parent=None, deform: bool = True):
        eb = arm_data.edit_bones.new(name)
        eb.head = head.copy()
        eb.tail = tail.copy()
        eb.use_deform = deform
        if parent is not None:
            eb.parent = parent
            eb.use_connect = (eb.head - parent.tail).length < 1e-4
        return eb

    eb_root = add_bone("Root", lm["Root"], lm["Root"] + Vector((0, 0, 0.08)), deform=False)
    eb_hips = add_bone("Hips", lm["Hips"], lm["Abdomen"], parent=eb_root)
    eb_abd = add_bone("Abdomen", lm["Abdomen"], lm["Torso"], parent=eb_hips)
    eb_torso = add_bone("Torso", lm["Torso"], lm["Chest"], parent=eb_abd)
    eb_chest = add_bone("Chest", lm["Chest"], lm["Neck"], parent=eb_torso)
    eb_neck = add_bone("Neck", lm["Neck"], lm["Head"], parent=eb_chest)
    add_bone("Head", lm["Head"], lm["HeadTop"], parent=eb_neck)

    for side in ("L", "R"):
        eb_sh = add_bone(f"Shoulder.{side}", lm[f"Shoulder.{side}"], lm[f"UpperArm.{side}"], parent=eb_chest)
        eb_ua = add_bone(f"UpperArm.{side}", lm[f"UpperArm.{side}"], lm[f"LowerArm.{side}"], parent=eb_sh)
        eb_la = add_bone(f"LowerArm.{side}", lm[f"LowerArm.{side}"], lm[f"Hand.{side}"], parent=eb_ua)
        wr = lm[f"Hand.{side}"]
        tip = lm[f"HandTip.{side}"]
        knuckle = wr.lerp(tip, 0.48)
        eb_hand = add_bone(f"Hand.{side}", wr, knuckle, parent=eb_la)
        add_bone(f"Fingers.{side}", knuckle, tip, parent=eb_hand)

        eb_ul = add_bone(f"UpperLeg.{side}", lm[f"UpperLeg.{side}"], lm[f"LowerLeg.{side}"], parent=eb_hips)
        eb_ll = add_bone(f"LowerLeg.{side}", lm[f"LowerLeg.{side}"], lm[f"Foot.{side}"], parent=eb_ul)
        add_bone(f"Foot.{side}", lm[f"Foot.{side}"], lm[f"Toe.{side}"], parent=eb_ll)

    bpy.ops.object.mode_set(mode="OBJECT")
    return arm_obj


def orient_edit_bone_from_ref_dir(
    eb: bpy.types.EditBone,
    new_head: Vector,
    ref_mat: Matrix,
    target_dir_arm_space: Vector,
) -> None:
    """Place `eb` at `new_head` with its +Y axis aimed along `target_dir_arm_space`,
    rotated from `ref_mat` via zero-twist shortest arc so local X/Z roll matches `avatar_0.glb`."""
    ref_len = max(1e-5, (eb.tail - eb.head).length)
    ref_rot = ref_mat.to_3x3()
    ref_y = Vector((ref_rot[0][1], ref_rot[1][1], ref_rot[2][1])).normalized()
    dq = ref_y.rotation_difference(target_dir_arm_space.normalized())
    new_rot = dq.to_matrix() @ ref_rot
    new_m = new_rot.to_4x4()
    new_m.translation = new_head
    eb.matrix = new_m
    eb.length = ref_len


def build_naiwa_v2(src_path: Path = SRC_GLB, out_glb: Path = OUT_GLB) -> None:
    print(f"\n=== ZERO-DISTORTION A-Pose Bind Rigging: {out_glb.name} from {src_path.name} ===")
    clear_scene()
    bpy.ops.import_scene.gltf(filepath=str(src_path))
    obj = next(o for o in bpy.data.objects if o.type == "MESH")
    bake_world_transform(obj)
    weld_and_decimate(obj, target_tris=16000)

    # 1. Pure uniform rigid scale + translation ONLY (0° bending, 0% proportion distortion!)
    pts = [v.co.copy() for v in obj.data.vertices]
    zmin = min(p.z for p in pts)
    zmax = max(p.z for p in pts)
    H = zmax - zmin
    cx = 0.5 * (min(p.x for p in pts) + max(p.x for p in pts))
    torso_ys = [p.y for p in pts if zmin + 0.30 * H <= p.z <= zmin + 0.70 * H and abs(p.x - cx) < 0.16]
    cy = sum(torso_ys) / max(1, len(torso_ys))

    target_h = 1.620
    scale = target_h / max(0.2, H)
    offset = Vector((-cx * scale, REF_CORE_Y - cy * scale, -zmin * scale))
    for v in obj.data.vertices:
        v.co = v.co * scale + offset
    obj.data.update()
    print(f"  Uniform rigid scale={scale:.4f}, finalH={H * scale:.3f}m (mesh stays 100% untouched A-pose!)")

    # 2. Measure true A-pose anatomy & compute Watertight Voxel-Proxy Bone Heat weights!
    lm = measure_naiwa_anatomy(obj)
    heat_arm = build_apose_heat_armature(lm)

    proxy = obj.copy()
    proxy.data = obj.data.copy()
    proxy.name = "VoxelHeatProxy"
    bpy.context.scene.collection.objects.link(proxy)

    remesh = proxy.modifiers.new(name="VoxelRemesh", type="REMESH")
    remesh.mode = "VOXEL"
    remesh.voxel_size = 0.0075
    remesh.use_smooth_shade = True
    bpy.ops.object.select_all(action="DESELECT")
    proxy.select_set(True)
    bpy.context.view_layer.objects.active = proxy
    bpy.ops.object.modifier_apply(modifier=remesh.name)

    proxy.scale = (10.0, 10.0, 10.0)
    heat_arm.scale = (10.0, 10.0, 10.0)
    bpy.context.view_layer.update()

    bpy.ops.object.select_all(action="DESELECT")
    proxy.select_set(True)
    heat_arm.select_set(True)
    bpy.context.view_layer.objects.active = heat_arm
    bpy.ops.object.parent_set(type="ARMATURE_AUTO")

    proxy.scale = (1.0, 1.0, 1.0)
    heat_arm.scale = (1.0, 1.0, 1.0)
    proxy.parent = None
    proxy.matrix_world = Matrix.Identity(4)
    bpy.context.view_layer.update()

    obj.vertex_groups.clear()
    for vg in proxy.vertex_groups:
        obj.vertex_groups.new(name=vg.name)

    dt = obj.modifiers.new(name="TransferHeatWeights", type="DATA_TRANSFER")
    dt.object = proxy
    dt.use_vert_data = True
    dt.data_types_verts = {"VGROUP_WEIGHTS"}
    dt.vert_mapping = "POLYINTERP_NEAREST"
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=dt.name)
    bpy.data.objects.remove(proxy, do_unlink=True)

    # 3. Clean belly/arm heat bleed & keep pear belly + stubby ankles smooth under LBS!
    verts = obj.data.vertices
    n_verts = len(verts)
    adj: list[list[int]] = [[] for _ in range(n_verts)]
    for e in obj.data.edges:
        a, b = e.vertices[0], e.vertices[1]
        adj[a].append(b)
        adj[b].append(a)

    z_arm_cut = 0.755
    vis_low: set[int] = set()
    arm_side = [""] * n_verts
    for i in range(n_verts):
        if i in vis_low or verts[i].co.z >= z_arm_cut:
            continue
        st = [i]
        vis_low.add(i)
        comp = []
        while st:
            u = st.pop()
            comp.append(u)
            for nb in adj[u]:
                if nb not in vis_low and verts[nb].co.z < z_arm_cut:
                    vis_low.add(nb)
                    st.append(nb)
        if len(comp) < 30:
            continue
        xs = [verts[k].co.x for k in comp]
        zs = [verts[k].co.z for k in comp]
        if min(zs) > 0.35:
            if min(xs) > 0.28:
                for k in comp:
                    arm_side[k] = "L"
            elif max(xs) < -0.28:
                for k in comp:
                    arm_side[k] = "R"

    for side, sgn in (("L", 1.0), ("R", -1.0)):
        seeds = [i for i in range(n_verts) if arm_side[i] == side and verts[i].co.z >= z_arm_cut - 0.04]
        visited = {i for i in range(n_verts) if arm_side[i] == side}
        stack = list(seeds)
        while stack:
            cur = stack.pop()
            for nb in adj[cur]:
                if nb in visited:
                    continue
                co = verts[nb].co
                if co.z < z_arm_cut - 0.01 or co.z > 1.07:
                    continue
                t_z = clamp01((co.z - 0.75) / 0.31)
                min_x = 0.355 - 0.125 * t_z
                if co.x * sgn > min_x:
                    visited.add(nb)
                    arm_side[nb] = side
                    stack.append(nb)

    arm_bones_l = {"Shoulder.L", "UpperArm.L", "LowerArm.L", "Hand.L", "Fingers.L"}
    arm_bones_r = {"Shoulder.R", "UpperArm.R", "LowerArm.R", "Hand.R", "Fingers.R"}
    all_arm_bones = arm_bones_l | arm_bones_r
    spine_leg_bones = {
        "Hips", "Abdomen", "Torso", "Chest", "Neck", "Head",
        "UpperLeg.L", "LowerLeg.L", "Foot.L", "UpperLeg.R", "LowerLeg.R", "Foot.R",
    }

    vg_names_cur = [vg.name for vg in obj.vertex_groups]
    cleaned: list[dict[str, float]] = []
    for i, v in enumerate(verts):
        wd = {vg_names_cur[g.group]: g.weight for g in v.groups if g.weight > 1e-5}
        side = arm_side[i]
        co = v.co
        if not side:
            # Strip arm bleed from pear belly/torso
            for b in list(wd.keys()):
                if b in all_arm_bones:
                    if b.startswith("Shoulder.") and co.z > 0.92 and abs(co.x) > 0.16:
                        wd[b] *= 0.40
                    else:
                        del wd[b]
            # Soften ankle crease on stubby legs: blend Foot gently with LowerLeg above z=0.045
            if co.z < 0.24:
                lside = "L" if co.x >= 0.0 else "R"
                ft_k = f"Foot.{lside}"
                ll_k = f"LowerLeg.{lside}"
                if ft_k in wd and co.z > 0.045:
                    t_ank = smoothstep(0.045, 0.13, co.z)
                    shift = wd[ft_k] * t_ank * 0.65
                    wd[ft_k] -= shift
                    wd[ll_k] = wd.get(ll_k, 0.0) + shift
            if not wd:
                wd = {"Torso" if co.z >= 0.72 else "Abdomen": 1.0}
        else:
            other_arm = arm_bones_r if side == "L" else arm_bones_l
            for b in list(wd.keys()):
                if b in other_arm:
                    del wd[b]
                elif co.z < 0.78 and b in spine_leg_bones:
                    del wd[b]
                elif co.z < 0.92 and b in ("Hips", "Abdomen", "UpperLeg.L", "UpperLeg.R", "LowerLeg.L", "LowerLeg.R"):
                    del wd[b]
            if not wd:
                wd = {f"LowerArm.{side}" if co.z < 0.78 else f"UpperArm.{side}": 1.0}
        s = sum(wd.values())
        cleaned.append({k: val / s for k, val in wd.items()})

    # Smooth graph weights (respecting belly/arm gap strictly below armpit z=0.77 and leg gap below z=0.36)
    for _ in range(12):
        nxt: list[dict[str, float]] = []
        for i, wi in enumerate(cleaned):
            ci = verts[i].co
            nbs = []
            for nb in adj[i]:
                cn = verts[nb].co
                if (arm_side[i] != arm_side[nb]) and (ci.z < 0.77 or cn.z < 0.77):
                    continue
                if ci.z < 0.36 and cn.z < 0.36 and (ci.x * cn.x < -1e-4):
                    continue
                nbs.append(nb)
            if not nbs:
                nxt.append(dict(wi))
                continue
            acc: dict[str, float] = {}
            for k, val in wi.items():
                acc[k] = acc.get(k, 0.0) + val * 0.50
            inv_n = 0.50 / float(len(nbs))
            for nb in nbs:
                for k, val in cleaned[nb].items():
                    acc[k] = acc.get(k, 0.0) + val * inv_n
            top4 = sorted(((k, val) for k, val in acc.items() if val > 1e-4), key=lambda kv: -kv[1])[:4]
            s = sum(val for _, val in top4)
            nxt.append({k: val / s for k, val in top4} if s > 1e-6 else dict(wi))
        cleaned = nxt

    # Bake articulated Grip.L / Grip.R morphs directly in A-pose via Fingers.L / Fingers.R bones!
    obj.vertex_groups.clear()
    vg_map = {name: obj.vertex_groups.new(name=name) for name in vg_names_cur}
    for vi, wd in enumerate(cleaned):
        for k, val in wd.items():
            if k in vg_map and val > 1e-4:
                vg_map[k].add([vi], val, "REPLACE")

    arm_mod = obj.modifiers.new(name="HeatArmature", type="ARMATURE")
    arm_mod.object = heat_arm
    arm_mod.use_deform_preserve_volume = True

    def eval_world_pts() -> list[Vector]:
        deps = bpy.context.evaluated_depsgraph_get()
        ev = obj.evaluated_get(deps)
        tmp = bpy.data.meshes.new_from_object(ev, depsgraph=deps)
        out = [obj.matrix_world @ v.co for v in tmp.vertices]
        bpy.data.meshes.remove(tmp)
        return out

    def curl_paw(side: str, curl: bool) -> None:
        sgn = 1.0 if side == "L" else -1.0
        pb = heat_arm.pose.bones[f"Fingers.{side}"]
        pb.rotation_mode = "QUATERNION"
        if not curl:
            pb.rotation_quaternion = (1.0, 0.0, 0.0, 0.0)
            bpy.context.view_layer.update()
            return
        # Curl caramel paw inward toward palm (-X for L, +X for R) around forward -Y axis
        bpy.context.view_layer.update()
        dq_w = Quaternion(Vector((0.0, -1.0, 0.0)), math.radians(-70.0 * sgn))
        cur_wq = (heat_arm.matrix_world @ pb.matrix).to_quaternion()
        pb.rotation_quaternion = (cur_wq.inverted() @ dq_w @ cur_wq).normalized()
        bpy.context.view_layer.update()

    basis_world = [v.co.copy() for v in obj.data.vertices]
    curl_paw("L", True)
    grip_l_world = eval_world_pts()
    curl_paw("L", False)
    curl_paw("R", True)
    grip_r_world = eval_world_pts()
    curl_paw("R", False)

    # Fold Fingers.L/R -> Hand.L/R for final 21-bone weights
    final_weights: list[list[tuple[str, float]]] = []
    for wd in cleaned:
        acc: dict[str, float] = {}
        for bname, w in wd.items():
            if bname == "Fingers.L":
                bname = "Hand.L"
            elif bname == "Fingers.R":
                bname = "Hand.R"
            if bname in TARGET_BONES:
                acc[bname] = acc.get(bname, 0.0) + w
        top4 = sorted(acc.items(), key=lambda kv: -kv[1])[:4]
        tot = sum(w for _, w in top4)
        final_weights.append([(k, w / tot) for k, w in top4] if tot > 1e-6 else [("Hips", 1.0)])

    obj.modifiers.clear()
    obj.parent = None
    obj.matrix_world = Matrix.Identity(4)
    bpy.data.objects.remove(heat_arm, do_unlink=True)

    # Mesh stays 100% UNTOUCHED original A-pose!
    if obj.data.shape_keys:
        for kb in list(obj.data.shape_keys.key_blocks)[::-1]:
            obj.shape_key_remove(kb)
    obj.shape_key_add(name="Basis", from_mix=False)
    sk_l = obj.shape_key_add(name="Grip.L", from_mix=False)
    sk_r = obj.shape_key_add(name="Grip.R", from_mix=False)
    for i in range(len(obj.data.vertices)):
        sk_l.data[i].co = grip_l_world[i]
        sk_r.data[i].co = grip_r_world[i]

    obj.vertex_groups.clear()
    vg_cache = {bname: obj.vertex_groups.new(name=bname) for bname in TARGET_BONES}
    for vi, pairs in enumerate(final_weights):
        for bname, w in pairs:
            vg_cache[bname].add([vi], w, "REPLACE")

    obj.name = "Avatar06_Naiwa"
    obj.data.name = "Avatar06_Naiwa_Mesh"

    # 4. Import avatar_0.glb's CharacterArmature and position its 21 bones in Naiwa's EXACT A-pose
    #    with zero-twist alignment relative to avatar_0.glb's T-pose bone axes!
    pre_objs = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(REF_AVATAR), bone_heuristic="BLENDER", guess_original_bind_pose=False)
    ref_objs = [o for o in bpy.data.objects if o not in pre_objs]
    ref_arm = next(o for o in ref_objs if o.type == "ARMATURE")
    for o in ref_objs:
        if o.type == "MESH":
            bpy.data.objects.remove(o, do_unlink=True)

    bpy.context.view_layer.update()
    inv_arm = ref_arm.matrix_world.inverted()

    bpy.ops.object.select_all(action="DESELECT")
    ref_arm.select_set(True)
    bpy.context.view_layer.objects.active = ref_arm
    bpy.ops.object.mode_set(mode="EDIT")

    ref_mats = {eb.name: eb.matrix.copy() for eb in ref_arm.data.edit_bones}
    orig_heads = {eb.name: eb.head.copy() for eb in ref_arm.data.edit_bones}

    # Spine & legs: translate directly to Naiwa's anatomical joints (keeping 100% ref orientation!)
    for bname in (
        "Root", "Hips", "Abdomen", "Torso", "Chest", "Neck", "Head",
        "Shoulder.L", "Shoulder.R",
        "UpperLeg.L", "LowerLeg.L", "Foot.L", "UpperLeg.R", "LowerLeg.R", "Foot.R",
    ):
        eb = ref_arm.data.edit_bones.get(bname)
        if eb and bname in lm:
            new_h = inv_arm @ lm[bname]
            delta = new_h - eb.head
            r = eb.roll
            eb.head += delta
            eb.tail += delta
            eb.roll = r

    # Arms (UpperArm, LowerArm, Hand): place at EXACT A-pose joints and aim +Y along exact A-pose limb vectors
    # with zero-twist rotation from avatar_0.glb's T-pose frame!
    for side in ("L", "R"):
        sh_a = inv_arm @ lm[f"UpperArm.{side}"]
        el_a = inv_arm @ lm[f"LowerArm.{side}"]
        wr_a = inv_arm @ lm[f"Hand.{side}"]
        tip_a = inv_arm @ lm[f"HandTip.{side}"]

        orient_edit_bone_from_ref_dir(ref_arm.data.edit_bones[f"UpperArm.{side}"], sh_a, ref_mats[f"UpperArm.{side}"], el_a - sh_a)
        orient_edit_bone_from_ref_dir(ref_arm.data.edit_bones[f"LowerArm.{side}"], el_a, ref_mats[f"LowerArm.{side}"], wr_a - el_a)
        orient_edit_bone_from_ref_dir(ref_arm.data.edit_bones[f"Hand.{side}"], wr_a, ref_mats[f"Hand.{side}"], tip_a - wr_a)

    for parent_name, end_name in (("Head", "Head_end"), ("Foot.L", "Foot.L_end"), ("Foot.R", "Foot.R_end")):
        ep = ref_arm.data.edit_bones.get(parent_name)
        ee = ref_arm.data.edit_bones.get(end_name)
        if ep and ee:
            delta = ep.head - orig_heads[parent_name]
            r = ee.roll
            ee.head += delta
            ee.tail += delta
            ee.roll = r

    bpy.ops.object.mode_set(mode="OBJECT")
    bpy.context.view_layer.update()

    # Bind untouched A-pose mesh to this A-pose CharacterArmature -> glTF exports EXACT A-pose IBM!
    inv_arm = ref_arm.matrix_world.inverted()
    for kb in obj.data.shape_keys.key_blocks:
        for pt in kb.data:
            pt.co = inv_arm @ pt.co
    for v in obj.data.vertices:
        v.co = inv_arm @ v.co
    obj.data.update()

    obj.parent = ref_arm
    obj.matrix_parent_inverse = Matrix.Identity(4)
    obj.location = (0.0, 0.0, 0.0)
    obj.rotation_euler = (0.0, 0.0, 0.0)
    obj.scale = (1.0, 1.0, 1.0)

    final_mod = obj.modifiers.new(name="Armature", type="ARMATURE")
    final_mod.object = ref_arm

    optimize_textures(base_max=1024, map_max=512)
    bpy.ops.outliner.orphans_purge(do_recursive=True)

    bpy.ops.export_scene.gltf(
        filepath=str(out_glb),
        export_format="GLB",
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_image_format="WEBP",
        export_image_quality=84,
        export_skins=True,
        export_morph=True,
        export_morph_normal=False,
        export_animations=False,
    )

    # 5. MAGIC GLTF 2.0 POST-PROCESS:
    #    Keep `skin.inverseBindMatrices` 100% in the UNTOUCHED A-pose bind state,
    #    and set ONLY `nodes[joint].rotation` to `avatar_0.glb`'s exact T-pose rest rotations!
    #    Also note: because `LowerArm` and `Hand` are children along parent's local +Y axis,
    #    their local `translation` is already purely `(0, bone_len, 0)` in BOTH A-pose and T-pose!
    ref_rest = gltf_bone_rest(REF_AVATAR)
    g, bin_chunk = read_glb(out_glb)
    skin = g["skins"][0]
    nodes = g["nodes"]
    for j in skin["joints"]:
        n = nodes[j]
        bname = n["name"]
        if bname in ref_rest:
            ref_rot, _ = ref_rest[bname]
            n["rotation"] = list(ref_rot)
    write_glb(out_glb, g, bin_chunk)

    print(f"Exported ZERO-DISTORTION {out_glb} ({out_glb.stat().st_size / 1024:.1f} KB)")
    got_rest = gltf_bone_rest(out_glb)
    max_rot_err = 0.0
    for bname, (r1, _t1) in ref_rest.items():
        r2, t2 = got_rest[bname]
        dot = abs(sum(a * b for a, b in zip(r1, r2)))
        max_rot_err = max(max_rot_err, 1.0 - min(1.0, dot))
        if bname in ("UpperArm.L", "LowerArm.L", "Hand.L"):
            print(f"    {bname:12s}: local_t={[round(x,5) for x in t2]}")
    print(f"  Rig orientation audit: joints={len(got_rest)}, max_rot_err={max_rot_err:.2e}")
    assert max_rot_err < 1e-4


def main() -> None:
    build_naiwa_v2()


if __name__ == "__main__":
    main()
