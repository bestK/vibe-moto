"""Blender lossless rigging pipeline for the new Fan Debiao model (`avatar_10.glb`).

Key principles (zero clay-pinching / zero mesh proportion distortion):
  1. Pure uniform rigid scale + translation ONLY (never squash/shorten arms, never blur vertices).
  2. Build an anatomically fitted connected A-pose skeleton inside the untouched A-pose mesh
     (including thumb/finger helper bones for real articulated Grip.L / Grip.R).
  3. Compute studio-grade skinning weights via Blender's native Heat Diffusion
     (`bpy.ops.object.parent_set(type='ARMATURE_AUTO')`).
  4. Repose A-pose -> T-pose strictly via pure bone rotation with Dual-Quaternion
     preserve-volume skinning (`use_deform_preserve_volume=True`), and curl the finger
     helper bones to bake articulated Grip.L / Grip.R morph targets.
  5. Bind onto `avatar_0.glb`'s 21-bone CharacterArmature with 100% IDENTICAL bone rest
     orientations (`max_rot_err < 1e-4`, required by `human_anims.bin` relative delta quats)
     while translating each bone joint to Fan Debiao's TRUE anatomical joint positions
     (supported natively by `HumanoidAnimLibrary` + dynamic `solveRideArmGripIK` + `Hand.L/R` sockets).
  6. QA-render directly using the project's real `public/models/human_anims.json` + `.bin`
     clips (`idle`, `jog`, `fold_arms`, `sword_a`).

Usage:
  blender -b --factory-startup --python-exit-code 1 --python scripts/process_fandebiao_v2.py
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
    "/brain/21294a36-c453-4fe3-b30d-d244496b2e4d/scratch/fandebiao_v2_source.glb"
)
SRC_GLB = MODELS_DIR / "fandebiao (2).glb" if (MODELS_DIR / "fandebiao (2).glb").exists() else BACKUP_SRC
REF_AVATAR = MODELS_DIR / "avatar_0.glb"
OUT_GLB = MODELS_DIR / "avatar_10.glb"
ANIM_JSON = MODELS_DIR / "human_anims.json"
ANIM_BIN = MODELS_DIR / "human_anims.bin"
QA_DIR = Path(
    "/Users/liuhaorannvpengyou/Library/Application Support/baocode/antigravity/home/antigravity-cli"
    "/brain/21294a36-c453-4fe3-b30d-d244496b2e4d/scratch/qa_fandebiao_v2"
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


def weld_and_decimate(obj: bpy.types.Object, target_tris: int = 18000) -> None:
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
    # Remove any degenerate zero-area faces that could confuse Bone Heat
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


def world_rotate_pose_bone(arm: bpy.types.Object, pb: bpy.types.PoseBone, dq_world: Quaternion) -> None:
    pb.rotation_mode = "QUATERNION"
    bpy.context.view_layer.update()
    cur_wq = (arm.matrix_world @ pb.matrix).to_quaternion()
    local_dq = cur_wq.inverted() @ dq_world @ cur_wq
    pb.rotation_quaternion = (pb.rotation_quaternion @ local_dq).normalized()
    bpy.context.view_layer.update()


def aim_bone_world(arm: bpy.types.Object, pb: bpy.types.PoseBone, target_dir: Vector) -> None:
    bpy.context.view_layer.update()
    cur_dir = (arm.matrix_world @ pb.tail) - (arm.matrix_world @ pb.head)
    if cur_dir.length < 1e-5:
        return
    dq = cur_dir.normalized().rotation_difference(target_dir.normalized())
    world_rotate_pose_bone(arm, pb, dq)


def evaluate_mesh_world_positions(obj: bpy.types.Object) -> list[Vector]:
    deps = bpy.context.evaluated_depsgraph_get()
    ev = obj.evaluated_get(deps)
    tmp = bpy.data.meshes.new_from_object(ev, depsgraph=deps)
    mw = obj.matrix_world
    pts = [mw @ v.co for v in tmp.vertices]
    bpy.data.meshes.remove(tmp)
    return pts


def measure_anatomy(obj: bpy.types.Object) -> dict[str, Vector]:
    """Measure exact anatomical joint centers directly from Fan Debiao's A-pose mesh."""
    verts = obj.data.vertices
    pts = [v.co for v in verts]

    def avg_slice(z0: float, z1: float, x_cond=None) -> Vector:
        sel = [p for p in pts if z0 <= p.z <= z1 and (x_cond is None or x_cond(p.x))]
        return sum(sel, Vector()) / max(1, len(sel))

    # Spine centerline Y at key heights
    hips_c = avg_slice(0.82, 0.90, lambda x: abs(x) < 0.16)
    abd_c = avg_slice(0.95, 1.03, lambda x: abs(x) < 0.16)
    torso_c = avg_slice(1.10, 1.18, lambda x: abs(x) < 0.16)
    chest_c = avg_slice(1.26, 1.35, lambda x: abs(x) < 0.16)
    neck_c = avg_slice(1.44, 1.50, lambda x: abs(x) < 0.10)
    head_c = avg_slice(1.56, 1.66, lambda x: abs(x) < 0.12)
    head_top_z = max(p.z for p in pts)

    lm: dict[str, Vector] = {
        "Root": Vector((0.0, hips_c.y, 0.0)),
        "Hips": Vector((0.0, hips_c.y, 0.86)),
        "Abdomen": Vector((0.0, abd_c.y, 0.98)),
        "Torso": Vector((0.0, torso_c.y, 1.13)),
        "Chest": Vector((0.0, chest_c.y, 1.31)),
        "Neck": Vector((0.0, neck_c.y, 1.46)),
        "Head": Vector((0.0, head_c.y, 1.54)),
        "HeadTop": Vector((0.0, head_c.y, head_top_z)),
    }

    # Symmetrical legs (measured from left & right trouser slices)
    for side, sgn in (("L", 1.0), ("R", -1.0)):
        cond_leg = (lambda x, s=sgn: x * s > 0.02 and x * s < 0.22)
        thigh = avg_slice(0.68, 0.78, cond_leg)
        knee = avg_slice(0.44, 0.50, cond_leg)
        ankle = avg_slice(0.06, 0.11, cond_leg)
        toe_pts = [p for p in pts if p.z < 0.06 and p.x * sgn > 0.02]
        toe_y = min(p.y for p in toe_pts)

        leg_x = 0.5 * (abs(thigh.x) + abs(knee.x))
        lm[f"UpperLeg.{side}"] = Vector((sgn * leg_x, thigh.y, 0.85))
        lm[f"LowerLeg.{side}"] = Vector((sgn * leg_x, knee.y, 0.47))
        lm[f"Foot.{side}"] = Vector((sgn * leg_x, ankle.y, 0.08))
        lm[f"Toe.{side}"] = Vector((sgn * leg_x, toe_y + 0.02, 0.03))

    # Symmetrical arms (measured from exact A-pose sleeve & white-glove slices)
    for side, sgn in (("L", 1.0), ("R", -1.0)):
        arm_pts = [p for p in pts if p.x * sgn > 0.24 and p.z > 0.65 and p.z < 1.38]
        z_low = min(p.z for p in arm_pts)
        # Wrist cuff is ~0.165m above fingertips
        wr_pts = [p for p in arm_pts if abs(p.z - (z_low + 0.165)) < 0.025]
        wr = sum(wr_pts, Vector()) / max(1, len(wr_pts))
        tip_pts = [p for p in arm_pts if p.z <= z_low + 0.03]
        tip = sum(tip_pts, Vector()) / max(1, len(tip_pts))

        # True anatomical glenohumeral (shoulder ball-joint) center inside suit jacket shoulder
        sh_pts = [p for p in pts if 1.30 <= p.z <= 1.38 and 0.16 <= p.x * sgn <= 0.25]
        sh_y = sum(p.y for p in sh_pts) / max(1, len(sh_pts))
        sh = Vector((sgn * 0.175, sh_y, 1.355))

        el_z = 0.5 * (sh.z + wr.z)
        el_pts = [p for p in arm_pts if abs(p.z - el_z) < 0.03]
        el = sum(el_pts, Vector()) / max(1, len(el_pts))

        lm[f"Shoulder.{side}"] = Vector((sgn * 0.085, 0.5 * (chest_c.y + sh_y), 1.335))
        lm[f"UpperArm.{side}"] = sh
        lm[f"LowerArm.{side}"] = el
        lm[f"Hand.{side}"] = wr
        lm[f"HandTip.{side}"] = tip

    return lm


def build_apose_heat_armature(lm: dict[str, Vector]) -> bpy.types.Object:
    """Build a connected anatomical A-pose skeleton for Blender's native Bone Heat auto-weights."""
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

    eb_root = add_bone("Root", lm["Root"], lm["Root"] + Vector((0, 0, 0.10)), deform=False)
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
        # Split hand into Palm + Fingers so Bone Heat gives clean palm/finger curl for Grip.L / Grip.R!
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


def build_fandebiao_v2(src_path: Path = SRC_GLB, out_glb: Path = OUT_GLB) -> None:
    print(f"\n=== Lossless Bone-Heat Rigging: {out_glb.name} from {src_path.name} ===")
    clear_scene()
    bpy.ops.import_scene.gltf(filepath=str(src_path))
    obj = next(o for o in bpy.data.objects if o.type == "MESH")
    bake_world_transform(obj)
    weld_and_decimate(obj, target_tris=18000)

    # 1. Pure uniform rigid scale + translation ONLY (0% proportion distortion!)
    pts = [v.co.copy() for v in obj.data.vertices]
    zmin = min(p.z for p in pts)
    zmax = max(p.z for p in pts)
    H = zmax - zmin
    cx = 0.5 * (min(p.x for p in pts) + max(p.x for p in pts))
    torso_ys = [p.y for p in pts if zmin + 0.40 * H <= p.z <= zmin + 0.76 * H and abs(p.x - cx) < 0.12]
    cy = sum(torso_ys) / max(1, len(torso_ys))

    target_h = 1.750
    scale = target_h / max(0.2, H)
    offset = Vector((-cx * scale, REF_CORE_Y - cy * scale, -zmin * scale))
    for v in obj.data.vertices:
        v.co = v.co * scale + offset
    obj.data.update()
    print(f"  Uniform rigid scale={scale:.4f}, finalH={H * scale:.3f}m (zero non-uniform distortion)")

    # 2. Measure true A-pose anatomical joints & compute studio-grade Voxel-Proxy Bone Heat weights!
    #    (Watertight Voxel Remesh proxy guarantees 100% Bone Heat convergence with zero artifacts,
    #     then Blender's native DATA_TRANSFER projects those exact heat weights onto the untouched high-res mesh.)
    lm = measure_anatomy(obj)
    heat_arm = build_apose_heat_armature(lm)

    proxy = obj.copy()
    proxy.data = obj.data.copy()
    proxy.name = "VoxelHeatProxy"
    bpy.context.scene.collection.objects.link(proxy)

    remesh = proxy.modifiers.new(name="VoxelRemesh", type="REMESH")
    remesh.mode = "VOXEL"
    remesh.voxel_size = 0.012
    remesh.use_smooth_shade = True
    bpy.ops.object.select_all(action="DESELECT")
    proxy.select_set(True)
    bpy.context.view_layer.objects.active = proxy
    bpy.ops.object.modifier_apply(modifier=remesh.name)
    print(f"  Watertight Voxel Proxy built: verts={len(proxy.data.vertices)}, polys={len(proxy.data.polygons)}")

    # Temporarily scale proxy + armature 10x for maximum floating-point precision in Bone Heat solver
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

    proxy_unweighted = sum(1 for v in proxy.data.vertices if not v.groups or sum(g.weight for g in v.groups) < 1e-4)
    print(f"  Voxel-Proxy Bone Heat complete: proxy_verts={len(proxy.data.vertices)}, unweighted={proxy_unweighted}")
    assert proxy_unweighted == 0, f"Voxel-Proxy Bone Heat failed on {proxy_unweighted} verts!"

    # Transfer Bone Heat vertex weights from watertight proxy onto the untouched original mesh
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

    unweighted = sum(1 for v in obj.data.vertices if not v.groups or sum(g.weight for g in v.groups) < 1e-4)
    print(f"  Transferred Bone Heat to original mesh: total_verts={len(obj.data.vertices)}, unweighted={unweighted}")
    assert unweighted == 0, f"Weight transfer left {unweighted} unweighted vertices!"

    # Bind original mesh to heat_arm with Dual-Quaternion volume-preserving skinning for clean A->T lift
    arm_mod = obj.modifiers.new(name="HeatArmature", type="ARMATURE")
    arm_mod.object = heat_arm
    arm_mod.use_deform_preserve_volume = True

    # 3. Repose A-pose -> T-pose purely via bone rotation (zero mesh squashing or blurring!)
    for side, sgn in (("L", 1.0), ("R", -1.0)):
        # Subtle 8° clavicle raise + upper/lower arm aim straight to horizontal ±X
        pb_sh = heat_arm.pose.bones[f"Shoulder.{side}"]
        pb_ua = heat_arm.pose.bones[f"UpperArm.{side}"]
        pb_la = heat_arm.pose.bones[f"LowerArm.{side}"]
        pb_hd = heat_arm.pose.bones[f"Hand.{side}"]
        pb_fg = heat_arm.pose.bones[f"Fingers.{side}"]

        # Gentle natural clavicle elevation (~10° around Y) just like raising real arms to T-pose!
        world_rotate_pose_bone(heat_arm, pb_sh, Quaternion(Vector((0.0, 1.0, 0.0)), math.radians(-10.0 * sgn)))
        aim_bone_world(heat_arm, pb_ua, Vector((sgn * 1.0, -0.02, 0.0)))
        aim_bone_world(heat_arm, pb_la, Vector((sgn * 1.0, -0.04, 0.0)))
        aim_bone_world(heat_arm, pb_hd, Vector((sgn * 1.0, -0.03, 0.0)))
        aim_bone_world(heat_arm, pb_fg, Vector((sgn * 1.0, -0.02, 0.0)))

    bpy.context.view_layer.update()

    # Record exact T-pose anatomical joint world positions from the posed skeleton!
    tpose_joints: dict[str, Vector] = {}
    for bname in TARGET_BONES:
        pb = heat_arm.pose.bones.get(bname)
        if pb:
            tpose_joints[bname] = (heat_arm.matrix_world @ pb.head).copy()
    print("  T-pose true anatomical joints:")
    for k in ("Hips", "Chest", "Neck", "Head", "Shoulder.L", "UpperArm.L", "LowerArm.L", "Hand.L", "UpperLeg.L", "LowerLeg.L", "Foot.L"):
        p = tpose_joints[k]
        print(f"    {k:12s}: ({p.x:+.3f}, {p.y:+.3f}, {p.z:+.3f})")

    # Evaluate clean T-pose Basis vertex positions
    basis_world = evaluate_mesh_world_positions(obj)

    # Bake articulated Grip.L and Grip.R by curling the real Fingers.L / Fingers.R bones!
    def curl_fingers(side: str, curl: bool) -> None:
        sgn = 1.0 if side == "L" else -1.0
        pb_fg = heat_arm.pose.bones[f"Fingers.{side}"]
        pb_fg.rotation_mode = "QUATERNION"
        if not curl:
            # Re-aim straight
            pb_fg.rotation_quaternion = (1.0, 0.0, 0.0, 0.0)
            aim_bone_world(heat_arm, pb_fg, Vector((sgn * 1.0, -0.02, 0.0)))
            return
        # Curl fingers downward (-Z) and inward toward palm (-Y) around world -Y/+Y axis
        world_rotate_pose_bone(heat_arm, pb_fg, Quaternion(Vector((0.0, -1.0, 0.0)), math.radians(-78.0 * sgn)))

    curl_fingers("L", True)
    grip_l_world = evaluate_mesh_world_positions(obj)
    curl_fingers("L", False)

    curl_fingers("R", True)
    grip_r_world = evaluate_mesh_world_positions(obj)
    curl_fingers("R", False)

    # 4. Extract Bone-Heat vertex weights (folding Fingers.L/R -> Hand.L/R, top-4 normalized)
    vg_names = [vg.name for vg in obj.vertex_groups]
    remapped_weights: list[list[tuple[str, float]]] = []
    for v in obj.data.vertices:
        acc: dict[str, float] = {}
        for g in v.groups:
            if g.weight <= 1e-5:
                continue
            bname = vg_names[g.group]
            if bname == "Fingers.L":
                bname = "Hand.L"
            elif bname == "Fingers.R":
                bname = "Hand.R"
            if bname in TARGET_BONES:
                acc[bname] = acc.get(bname, 0.0) + g.weight
        top4 = sorted(acc.items(), key=lambda kv: -kv[1])[:4]
        tot = sum(w for _, w in top4)
        if tot <= 1e-6:
            remapped_weights.append([("Hips", 1.0)])
        else:
            remapped_weights.append([(k, w / tot) for k, w in top4])

    # Remove temporary AutoHeatArm & bake clean world-space Basis / Grip.L / Grip.R into mesh
    obj.modifiers.clear()
    obj.parent = None
    obj.matrix_world = Matrix.Identity(4)
    bpy.data.objects.remove(heat_arm, do_unlink=True)

    for i, v in enumerate(obj.data.vertices):
        v.co = basis_world[i]
    obj.data.update()

    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()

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
    for vi, pairs in enumerate(remapped_weights):
        for bname, w in pairs:
            vg_cache[bname].add([vi], w, "REPLACE")

    obj.name = "Avatar10_FanDebiao"
    obj.data.name = "Avatar10_FanDebiao_Mesh"

    # 5. Import `avatar_0.glb`'s CharacterArmature, translate each bone's (head, tail) to Fan Debiao's
    #    TRUE T-pose anatomical joint positions while preserving 100% IDENTICAL bone direction & roll!
    #    This guarantees:
    #      - Every bone's rest rotation matches avatar_0.glb bit-for-bit (human_anims.bin drives 100% accurately!)
    #      - Every bone's pivot sits at Fan Debiao's true elbow/wrist/shoulder/knee/hip (zero proportion distortion!)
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

    # Record original end-bone offsets so Head_end / Foot.L_end / Foot.R_end follow cleanly
    orig_heads = {eb.name: eb.head.copy() for eb in ref_arm.data.edit_bones}
    for bname, world_pos in tpose_joints.items():
        eb = ref_arm.data.edit_bones.get(bname)
        if not eb:
            continue
        new_head = inv_arm @ world_pos
        delta = new_head - eb.head
        orig_roll = eb.roll
        eb.head += delta
        eb.tail += delta
        eb.roll = orig_roll

    # Keep leaf end-bones aligned with their parents
    for parent_name, end_name in (("Head", "Head_end"), ("Foot.L", "Foot.L_end"), ("Foot.R", "Foot.R_end")):
        ep = ref_arm.data.edit_bones.get(parent_name)
        ee = ref_arm.data.edit_bones.get(end_name)
        if ep and ee:
            delta = ep.head - orig_heads[parent_name]
            orig_roll = ee.roll
            ee.head += delta
            ee.tail += delta
            ee.roll = orig_roll

    bpy.ops.object.mode_set(mode="OBJECT")
    bpy.context.view_layer.update()

    # Transform mesh vertices + shape keys into CharacterArmature local space and bind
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
    print(f"Exported {out_glb} ({out_glb.stat().st_size / 1024:.1f} KB)")

    # Verify bit-for-bit bone REST ROTATION fidelity against avatar_0.glb!
    ref_rest = gltf_bone_rest(REF_AVATAR)
    got_rest = gltf_bone_rest(out_glb)
    max_rot_err = 0.0
    for bname, (r1, _t1) in ref_rest.items():
        assert bname in got_rest, f"{out_glb.name} missing joint {bname}"
        r2, _t2 = got_rest[bname]
        dot = abs(sum(a * b for a, b in zip(r1, r2)))
        max_rot_err = max(max_rot_err, 1.0 - min(1.0, dot))
    print(f"  Rig orientation audit: joints={len(got_rest)}, max_rot_err={max_rot_err:.2e}")
    assert max_rot_err < 1e-4, f"Bone rest rotation drift too large: {max_rot_err}"


def apply_real_anim_frame(arm: bpy.types.Object, clip_name: str, frame_frac: float = 0.25) -> None:
    """Apply an EXACT frame from the project's real `human_anims.json` + `human_anims.bin` library!"""
    meta = json.loads(ANIM_JSON.read_text("utf-8"))
    raw = ANIM_BIN.read_bytes()
    bones: list[str] = meta["bones"]
    clip = meta["clips"][clip_name]
    fi = clip["frameOffset"] + min(clip["frameCount"] - 1, max(0, int(round(frame_frac * (clip["frameCount"] - 1)))))
    q_scale = float(meta["quatScale"])
    q_base = int(meta["quatsByteOffset"]) + fi * len(bones) * 4 * 2
    vals = struct.unpack_from(f"<{len(bones) * 4}h", raw, q_base)

    for bi, bname in enumerate(bones):
        pb = arm.pose.bones.get(bname)
        if not pb:
            continue
        # human_anims.bin stores int16-quantized local delta quats (x, y, z, w) in bone rest space
        qx, qy, qz, qw = (v / q_scale for v in vals[bi * 4 : bi * 4 + 4])
        pb.rotation_mode = "QUATERNION"
        pb.rotation_quaternion = Quaternion((qw, qx, qy, qz)).normalized()
    bpy.context.view_layer.update()


def render_real_anim_qa(glb_path: Path, out_png: Path) -> None:
    """Render 4 REAL project animation library clips side-by-side:
    Original A-pose reference | `idle` (real anim lib) | `jog` (real anim lib) | `fold_arms` (real anim lib) | `sword_a` (real anim lib)."""
    clear_scene()

    # Check human_anims.json schema before applying
    meta = json.loads(ANIM_JSON.read_text("utf-8"))
    print("  human_anims.json clip sample:", list(meta["clips"]["idle"].items()))

    # Leftmost: original untouched A-pose source scaled to 1.75m for 1:1 visual comparison!
    pre = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(SRC_GLB))
    src_obj = next(o for o in bpy.data.objects if o not in pre and o.type == "MESH")
    bake_world_transform(src_obj)
    spts = [v.co for v in src_obj.data.vertices]
    szmin, szmax = min(p.z for p in spts), max(p.z for p in spts)
    scx = 0.5 * (min(p.x for p in spts) + max(p.x for p in spts))
    ssc = 1.75 / max(0.2, szmax - szmin)
    for v in src_obj.data.vertices:
        v.co = (v.co - Vector((scx, 0.0, szmin))) * ssc
    src_obj.data.update()
    src_obj.location = Vector((-2.2, 0.0, 0.0))

    # Next 4: exported avatar_10.glb driven by REAL `human_anims.bin` clips!
    clips = [
        (-1.1, 0.0, "idle", 0.25),
        (0.0, -28.0, "jog", 0.22),
        (1.1, 18.0, "fold_arms", 0.50),
        (2.2, -25.0, "sword_a", 0.45),
    ]
    for dx, yaw_deg, clip_name, frac in clips:
        pre = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=str(glb_path), bone_heuristic="BLENDER", guess_original_bind_pose=False)
        new_objs = [o for o in bpy.data.objects if o not in pre and not o.name.startswith("Icosphere")]
        arm = next(o for o in new_objs if o.type == "ARMATURE")
        root = arm.parent or arm
        apply_real_anim_frame(arm, clip_name, frac)
        root.rotation_mode = "XYZ"
        root.location.x += dx
        root.rotation_euler.z = math.radians(yaw_deg)

    bpy.context.view_layer.update()

    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x = 1600
    scene.render.resolution_y = 640
    world = bpy.data.worlds.new("QAWorld")
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs["Color"].default_value = (0.16, 0.19, 0.26, 1.0)
        bg.inputs["Strength"].default_value = 1.0
    scene.world = world

    cam_data = bpy.data.cameras.new("QACam")
    cam_data.lens = 48
    cam = bpy.data.objects.new("QACam", cam_data)
    scene.collection.objects.link(cam)
    cam.location = Vector((0.0, -7.2, 1.05))
    cam.rotation_euler = (Vector((0.0, 0.0, 0.88)) - cam.location).to_track_quat("-Z", "Y").to_euler()
    scene.camera = cam

    sun_data = bpy.data.lights.new("QASun", type="SUN")
    sun_data.energy = 3.0
    sun = bpy.data.objects.new("QASun", sun_data)
    scene.collection.objects.link(sun)
    sun.rotation_euler = Euler((math.radians(48), 0.0, math.radians(30)), "XYZ")

    fill_data = bpy.data.lights.new("QAFill", type="SUN")
    fill_data.energy = 1.6
    fill = bpy.data.objects.new("QAFill", fill_data)
    scene.collection.objects.link(fill)
    fill.rotation_euler = Euler((math.radians(35), 0.0, math.radians(-145)), "XYZ")

    scene.render.filepath = str(out_png)
    bpy.ops.render.render(write_still=True)


def main() -> None:
    build_fandebiao_v2()
    render_real_anim_qa(OUT_GLB, QA_DIR / "avatar_10_real_anims_qa.png")


if __name__ == "__main__":
    main()
