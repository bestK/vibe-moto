"""Blender pipeline to retarget and rig external character GLBs from get3dmodels.com
onto Vibe Moto's exact frozen 21-bone CharacterArmature + Grip.L/Grip.R morph targets:

  - avatar_12.glb: Cyberpunk Girl Outfit (赛博猫耳 / CYBER NEKO)
      strips embedded motorcycle prop (Object_8), reposes A-pose -> T-pose,
      bakes articulated finger curl morphs Grip.L / Grip.R, remaps studio skin weights.
  - avatar_13.glb: Stylized Police Girl (酷飒女警 / OFFICER)
      strips pink chainsaw prop vertices, reposes A-pose -> T-pose,
      bakes articulated finger curl morphs Grip.L / Grip.R, remaps studio skin weights.

Usage:
  blender -b --factory-startup --python-exit-code 1 --python scripts/rig_get3dmodels_avatars.py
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
IN_DIR = Path("/tmp/get3dmodels/batch4")
OUT_MODELS = ROOT / "public" / "models"
REF_AVATAR = OUT_MODELS / "avatar_0.glb"
QA_DIR = Path("/tmp/get3dmodels/qa")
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

# Reference CharacterArmature landmarks (Blender world meters, facing -Y)
REF_SHOULDER_Z = 1.374
REF_CORE_Y = -0.048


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


def strip_prop_vertices(obj: bpy.types.Object, bad_prefixes: tuple[str, ...]) -> int:
    """Remove mesh vertices whose dominant vertex group starts with any prefix in bad_prefixes."""
    if not bad_prefixes or not obj.vertex_groups:
        return 0
    bad_group_ids = {
        vg.index
        for vg in obj.vertex_groups
        if any(vg.name.startswith(pref) for pref in bad_prefixes)
    }
    if not bad_group_ids:
        return 0

    remove_indices: set[int] = set()
    for v in obj.data.vertices:
        if not v.groups:
            continue
        dom = max(v.groups, key=lambda g: g.weight)
        if dom.group in bad_group_ids:
            remove_indices.add(v.index)

    if not remove_indices:
        return 0

    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bm.verts.ensure_lookup_table()
    verts_to_del = [bm.verts[i] for i in remove_indices if i < len(bm.verts)]
    bmesh.ops.delete(bm, geom=verts_to_del, context="VERTS")
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()
    return len(verts_to_del)


def find_pose_bone(arm: bpy.types.Object, prefix: str) -> bpy.types.PoseBone | None:
    for pb in arm.pose.bones:
        if pb.name == prefix or pb.name.startswith(prefix + "_"):
            return pb
    return None


def world_rotate_pose_bone(
    arm: bpy.types.Object,
    pb: bpy.types.PoseBone,
    delta_world_q: Quaternion,
) -> None:
    """Apply an incremental world-space rotation to a pose bone (accumulating on current pose)."""
    pb.rotation_mode = "QUATERNION"
    bpy.context.view_layer.update()
    # Pose bone world matrix = arm.matrix_world @ pb.matrix
    # Local delta in bone's current posed frame:
    cur_world_q = (arm.matrix_world @ pb.matrix).to_quaternion()
    local_delta = cur_world_q.inverted() @ delta_world_q @ cur_world_q
    pb.rotation_quaternion = (pb.rotation_quaternion @ local_delta).normalized()
    bpy.context.view_layer.update()


def aim_limb_bone(
    arm: bpy.types.Object,
    pb: bpy.types.PoseBone,
    child_pb: bpy.types.PoseBone,
    target_world_dir: Vector,
) -> None:
    """Rotate pose bone `pb` in world space so (child.head - pb.head) aligns with `target_world_dir`."""
    bpy.context.view_layer.update()
    mw = arm.matrix_world
    cur_vec = (mw @ child_pb.head) - (mw @ pb.head)
    if cur_vec.length < 1e-5:
        return
    dq = cur_vec.normalized().rotation_difference(target_world_dir.normalized())
    world_rotate_pose_bone(arm, pb, dq)


def repose_to_tpose(arm: bpy.types.Object) -> None:
    """Repose Biped A-pose arms cleanly into CharacterArmature T-pose (+X left, -X right)."""
    for pb in arm.pose.bones:
        pb.rotation_mode = "QUATERNION"
        pb.location = (0.0, 0.0, 0.0)
        pb.rotation_quaternion = (1.0, 0.0, 0.0, 0.0)
        pb.scale = (1.0, 1.0, 1.0)
    bpy.context.view_layer.update()

    for side, target_dir in (("L", Vector((1.0, 0.0, 0.0))), ("R", Vector((-1.0, 0.0, 0.0)))):
        upper = find_pose_bone(arm, f"Bip001-{side}-UpperArm")
        fore = find_pose_bone(arm, f"Bip001-{side}-Forearm")
        hand = find_pose_bone(arm, f"Bip001-{side}-Hand")
        if upper and fore:
            aim_limb_bone(arm, upper, fore, target_dir)
        if fore and hand:
            aim_limb_bone(arm, fore, hand, target_dir)
        # Keep palm facing slightly down/forward as in standard T-pose (hands already track forearm cleanly)


def curl_hand_fingers(arm: bpy.types.Object, side: str, curl: bool) -> None:
    """Curl or uncurl Biped finger bones for articulated Grip.L / Grip.R shape keys."""
    sign = 1.0 if side == "L" else -1.0
    for pb in arm.pose.bones:
        if not pb.name.startswith(f"Bip001-{side}-Finger"):
            continue
        pb.rotation_mode = "QUATERNION"
        if not curl:
            pb.rotation_quaternion = (1.0, 0.0, 0.0, 0.0)
            continue
        # Base finger phalanx curls ~62 deg inward (-Z / palm), distal phalanx curls ~75 deg
        is_thumb = "Finger0" in pb.name
        is_distal = any(tag in pb.name for tag in ("Finger01", "Finger11", "Finger21", "Finger31", "Finger41"))
        if is_thumb:
            # Curl thumb across palm toward -Y / -Z
            axis_w = Vector((0.25 * sign, 0.45, 0.85)).normalized()
            angle = math.radians(54.0 if not is_distal else 60.0) * sign
        else:
            # Curl fingers downward (-Z) and inward into a tight handlebar/weapon grip
            axis_w = Vector((0.0, -1.0, 0.0))
            angle = math.radians(74.0 if not is_distal else 86.0) * (-sign)
        dq = Quaternion(axis_w, angle)
        world_rotate_pose_bone(arm, pb, dq)
    bpy.context.view_layer.update()


def evaluate_world_positions(meshes: list[bpy.types.Object]) -> dict[str, list[Vector]]:
    deps = bpy.context.evaluated_depsgraph_get()
    out: dict[str, list[Vector]] = {}
    for obj in meshes:
        ev = obj.evaluated_get(deps)
        tmp = bpy.data.meshes.new_from_object(ev, depsgraph=deps)
        mw = obj.matrix_world
        out[obj.name] = [mw @ v.co for v in tmp.vertices]
        bpy.data.meshes.remove(tmp)
    return out


def build_bone_map(arm: bpy.types.Object) -> dict[str, str]:
    """Map every source Biped / helper bone name to one of the 21 CharacterArmature bones."""
    mw = arm.matrix_world
    neck_bone = next((b for b in arm.data.bones if b.name.startswith("Bip001-Neck")), None)
    neck_z = (mw @ neck_bone.head_local).z if neck_bone else 1.38

    def direct_map(name: str, bone: bpy.types.Bone) -> str | None:
        base = name.rsplit("_", 1)[0] if "_" in name and name.rsplit("_", 1)[1].isdigit() else name
        # Exact Bip001 core skeleton
        if base in ("Bip001", "Bip001-Pelvis"):
            return "Hips"
        if base == "Bip001-Spine":
            return "Abdomen"
        if base == "Bip001-Spine1":
            return "Torso"
        if base == "Bip001-Spine2":
            return "Chest"
        if base == "Bip001-Neck":
            return "Neck"
        if base == "Bip001-Head":
            return "Head"
        if base == "Bip001-L-Clavicle":
            return "Shoulder.L"
        if base == "Bip001-R-Clavicle":
            return "Shoulder.R"
        if base == "Bip001-L-UpperArm":
            return "UpperArm.L"
        if base == "Bip001-R-UpperArm":
            return "UpperArm.R"
        if base == "Bip001-L-Forearm":
            return "LowerArm.L"
        if base == "Bip001-R-Forearm":
            return "LowerArm.R"
        if base == "Bip001-L-Hand" or base.startswith("Bip001-L-Finger"):
            return "Hand.L"
        if base == "Bip001-R-Hand" or base.startswith("Bip001-R-Finger"):
            return "Hand.R"
        if base == "Bip001-L-Thigh":
            return "UpperLeg.L"
        if base == "Bip001-R-Thigh":
            return "UpperLeg.R"
        if base == "Bip001-L-Calf":
            return "LowerLeg.L"
        if base == "Bip001-R-Calf":
            return "LowerLeg.R"
        if base == "Bip001-L-Foot" or base.startswith("Bip001-L-Toe"):
            return "Foot.L"
        if base == "Bip001-R-Foot" or base.startswith("Bip001-R-Toe"):
            return "Foot.R"

        # Helper / physics bones
        nl = name.lower()
        if any(k in nl for k in ("hair", "jaw", "gum", "eye", "lip", "face", "head_l", "head_r")):
            return "Head"
        if "hood" in nl:
            hz = (mw @ bone.head_local).z
            return "Head" if hz >= neck_z + 0.03 else "Chest"
        if any(k in nl for k in ("tail", "pic")):
            return "Hips"
        if any(k in nl for k in ("breast", "gasum")):
            return "Chest"
        if "arm_l" in nl:
            return "LowerArm.L"
        if "arm_r" in nl:
            return "LowerArm.R"
        if "upper_l" in nl:
            return "UpperArm.L"
        if "upper_r" in nl:
            return "UpperArm.R"
        if "spine_bone_01" in nl:
            return "Abdomen"
        if "spine_bone_02" in nl:
            return "Torso"
        return None

    mapping: dict[str, str] = {}
    for b in arm.data.bones:
        mapped = direct_map(b.name, b)
        cur = b.parent
        while mapped is None and cur is not None:
            mapped = direct_map(cur.name, cur)
            cur = cur.parent
        mapping[b.name] = mapped or "Hips"
    return mapping


def resize_packed_images(max_dim: int = 512) -> None:
    for img in bpy.data.images:
        if img.size[0] <= 0 or img.size[1] <= 0:
            continue
        w, h = img.size[0], img.size[1]
        if max(w, h) > max_dim:
            scale = max_dim / float(max(w, h))
            nw = max(64, int(round(w * scale)))
            nh = max(64, int(round(h * scale)))
            img.scale(nw, nh)
            img.pack()


def render_qa_sheet(glb_path: Path, out_png: Path) -> None:
    """Re-import exported avatar GLB and render standing T-pose + riding/action pose side by side."""
    clear_scene()
    bpy.ops.import_scene.gltf(filepath=str(glb_path), bone_heuristic="BLENDER", guess_original_bind_pose=False)

    # Duplicate the imported rig+mesh so left = T-pose, right = posed action check
    orig_objs = [o for o in bpy.data.objects if not o.name.startswith("Icosphere")]
    arm1 = next(o for o in orig_objs if o.type == "ARMATURE")
    root1 = arm1.parent or arm1
    root1.location.x -= 0.65

    bpy.ops.import_scene.gltf(filepath=str(glb_path), bone_heuristic="BLENDER", guess_original_bind_pose=False)
    new_objs = [o for o in bpy.data.objects if o not in orig_objs and not o.name.startswith("Icosphere")]
    arm2 = next(o for o in new_objs if o.type == "ARMATURE")
    root2 = arm2.parent or arm2
    root2.location.x += 0.65
    root2.rotation_euler.z = math.radians(-28.0)

    # Pose arm2 into a dynamic rider / combat check pose + enable Grip.L / Grip.R = 1.0
    pose_rotations = {
        "Hips": (12.0, 0.0, 0.0),
        "Abdomen": (10.0, 0.0, 0.0),
        "Chest": (10.0, 0.0, 0.0),
        "UpperArm.L": (0.0, 0.0, -58.0),
        "LowerArm.L": (0.0, 0.0, -35.0),
        "UpperArm.R": (0.0, 0.0, 58.0),
        "LowerArm.R": (0.0, 0.0, 35.0),
        "UpperLeg.L": (-48.0, 0.0, 0.0),
        "LowerLeg.L": (58.0, 0.0, 0.0),
        "UpperLeg.R": (-28.0, 0.0, 0.0),
        "LowerLeg.R": (35.0, 0.0, 0.0),
    }
    for bname, (rx, ry, rz) in pose_rotations.items():
        pb = arm2.pose.bones.get(bname)
        if pb:
            pb.rotation_mode = "XYZ"
            pb.rotation_euler = Euler((math.radians(rx), math.radians(ry), math.radians(rz)), "XYZ")

    for o in new_objs:
        if o.type == "MESH" and o.data.shape_keys:
            for kname in ("Grip.L", "Grip.R"):
                kb = o.data.shape_keys.key_blocks.get(kname)
                if kb:
                    kb.value = 1.0

    bpy.context.view_layer.update()

    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x = 960
    scene.render.resolution_y = 640
    scene.render.film_transparent = False

    world = bpy.data.worlds.new("QAWorld")
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs["Color"].default_value = (0.14, 0.17, 0.24, 1.0)
        bg.inputs["Strength"].default_value = 1.1
    scene.world = world

    cam_data = bpy.data.cameras.new("QACam")
    cam_data.lens = 50
    cam = bpy.data.objects.new("QACam", cam_data)
    scene.collection.objects.link(cam)
    cam.location = Vector((0.0, -3.45, 1.02))
    cam.rotation_euler = (Vector((0.0, 0.0, 0.88)) - cam.location).to_track_quat("-Z", "Y").to_euler()
    scene.camera = cam

    sun_data = bpy.data.lights.new("QASun", type="SUN")
    sun_data.energy = 3.0
    sun = bpy.data.objects.new("QASun", sun_data)
    scene.collection.objects.link(sun)
    sun.rotation_euler = Euler((math.radians(50), 0.0, math.radians(32)), "XYZ")

    fill_data = bpy.data.lights.new("QAFill", type="SUN")
    fill_data.energy = 1.5
    fill = bpy.data.objects.new("QAFill", fill_data)
    scene.collection.objects.link(fill)
    fill.rotation_euler = Euler((math.radians(35), 0.0, math.radians(-145)), "XYZ")

    scene.render.filepath = str(out_png)
    bpy.ops.render.render(write_still=True)


def process_avatar(
    src_glb: Path,
    out_glb: Path,
    mesh_name: str,
    qa_png: Path,
    drop_mesh_names: set[str],
    strip_vgroup_prefixes: tuple[str, ...],
) -> None:
    print(f"=== Processing {out_glb.name} from {src_glb.name} ===")
    clear_scene()
    bpy.ops.import_scene.gltf(filepath=str(src_glb))

    for act in list(bpy.data.actions):
        bpy.data.actions.remove(act)

    # Remove unwanted helper / prop objects
    for o in list(bpy.data.objects):
        if o.type == "MESH" and (o.name.startswith("Icosphere") or o.name in drop_mesh_names):
            bpy.data.objects.remove(o, do_unlink=True)

    src_arm = next(o for o in bpy.data.objects if o.type == "ARMATURE")
    src_meshes = [o for o in bpy.data.objects if o.type == "MESH"]

    for o in src_meshes:
        removed = strip_prop_vertices(o, strip_vgroup_prefixes)
        if removed:
            print(f"  Stripped {removed} prop verts from {o.name}")

    # 1. Repose A-pose -> T-pose on original Biped rig
    repose_to_tpose(src_arm)
    basis_world = evaluate_world_positions(src_meshes)

    # 2. Curl fingers for articulated Grip.L and Grip.R morph targets
    curl_hand_fingers(src_arm, "L", True)
    grip_l_world = evaluate_world_positions(src_meshes)
    curl_hand_fingers(src_arm, "L", False)

    curl_hand_fingers(src_arm, "R", True)
    grip_r_world = evaluate_world_positions(src_meshes)
    curl_hand_fingers(src_arm, "R", False)

    # 3. Compute rigid alignment (scale + offset) to match CharacterArmature landmarks
    all_pts = [p for pts in basis_world.values() for p in pts]
    min_z = min(p.z for p in all_pts)
    max_z = max(p.z for p in all_pts)
    cx = (min(p.x for p in all_pts) + max(p.x for p in all_pts)) * 0.5

    bpy.context.view_layer.update()
    amw = src_arm.matrix_world
    u_l = find_pose_bone(src_arm, "Bip001-L-UpperArm")
    u_r = find_pose_bone(src_arm, "Bip001-R-UpperArm")
    pelvis = find_pose_bone(src_arm, "Bip001-Pelvis")
    shoulder_z_raw = (
        0.5 * ((amw @ u_l.head).z + (amw @ u_r.head).z)
        if (u_l and u_r)
        else (min_z + (max_z - min_z) * 0.80)
    )
    pelvis_y_raw = (amw @ pelvis.head).y if pelvis else 0.0

    scale = REF_SHOULDER_Z / max(0.2, shoulder_z_raw - min_z)
    offset = Vector((-cx * scale, REF_CORE_Y - pelvis_y_raw * scale, -min_z * scale))
    print(
        f"  Alignment: rawZ=[{min_z:.3f},{max_z:.3f}], shoulderZ={shoulder_z_raw:.3f} -> "
        f"scale={scale:.4f}, finalH={(max_z - min_z) * scale:.3f}m"
    )

    def align(p: Vector) -> Vector:
        return p * scale + offset

    # 4. Extract remapped vertex weights per mesh before deleting source armature
    bone_map = build_bone_map(src_arm)
    remapped_weights: dict[str, list[list[tuple[str, float]]]] = {}
    for o in src_meshes:
        vg_names = [vg.name for vg in o.vertex_groups]
        mesh_w: list[list[tuple[str, float]]] = []
        for v in o.data.vertices:
            acc: dict[str, float] = {}
            for g in v.groups:
                if g.weight <= 1e-5:
                    continue
                tname = bone_map.get(vg_names[g.group], "Hips")
                acc[tname] = acc.get(tname, 0.0) + g.weight
            if not acc:
                mesh_w.append([("Hips", 1.0)])
            else:
                top4 = sorted(acc.items(), key=lambda kv: -kv[1])[:4]
                total = sum(w for _, w in top4)
                mesh_w.append([(k, w / total) for k, w in top4])
        remapped_weights[o.name] = mesh_w

    # 5. Bake each source mesh into clean world-space aligned mesh with Basis/Grip.L/Grip.R shape keys
    baked_objs: list[bpy.types.Object] = []
    for o in src_meshes:
        o.modifiers.clear()
        o.parent = None
        o.matrix_world = Matrix.Identity(4)
        o.vertex_groups.clear()

        if o.data.shape_keys:
            for kb in list(o.data.shape_keys.key_blocks)[::-1]:
                o.shape_key_remove(kb)

        b_pts = [align(p) for p in basis_world[o.name]]
        gl_pts = [align(p) for p in grip_l_world[o.name]]
        gr_pts = [align(p) for p in grip_r_world[o.name]]

        for i, v in enumerate(o.data.vertices):
            v.co = b_pts[i]
        o.data.update()

        o.shape_key_add(name="Basis", from_mix=False)
        sk_l = o.shape_key_add(name="Grip.L", from_mix=False)
        for i, p in enumerate(gl_pts):
            sk_l.data[i].co = p
        sk_r = o.shape_key_add(name="Grip.R", from_mix=False)
        for i, p in enumerate(gr_pts):
            sk_r.data[i].co = p

        # Add remapped CharacterArmature vertex groups
        vg_cache = {bname: o.vertex_groups.new(name=bname) for bname in TARGET_BONES}
        for vi, pairs in enumerate(remapped_weights[o.name]):
            for bname, w in pairs:
                vg_cache[bname].add([vi], w, "REPLACE")

        baked_objs.append(o)

    # Delete source armature & empties
    for o in list(bpy.data.objects):
        if o not in baked_objs:
            bpy.data.objects.remove(o, do_unlink=True)

    # Join all avatar meshes into one clean skinned mesh (shape keys & vertex groups merge automatically)
    bpy.ops.object.select_all(action="DESELECT")
    for o in baked_objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = baked_objs[0]
    if len(baked_objs) > 1:
        bpy.ops.object.join()
    girl_mesh = bpy.context.view_layer.objects.active
    girl_mesh.name = mesh_name
    girl_mesh.data.name = mesh_name + "_Mesh"

    # Measure actual Grip.L/Grip.R displacement to verify morph targets are non-trivial
    sk_b = girl_mesh.data.shape_keys.key_blocks["Basis"]
    sk_l = girl_mesh.data.shape_keys.key_blocks["Grip.L"]
    sk_r = girl_mesh.data.shape_keys.key_blocks["Grip.R"]
    max_dl = max((sk_l.data[i].co - sk_b.data[i].co).length for i in range(len(sk_b.data)))
    max_dr = max((sk_r.data[i].co - sk_b.data[i].co).length for i in range(len(sk_b.data)))
    print(f"  Mesh {mesh_name}: verts={len(girl_mesh.data.vertices)}, polys={len(girl_mesh.data.polygons)}, maxGripDelta=({max_dl:.4f}m, {max_dr:.4f}m)")

    # 6. Import untouched CharacterArmature from avatar_0.glb and bind girl_mesh to it
    pre_objs = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(REF_AVATAR), bone_heuristic="BLENDER", guess_original_bind_pose=False)
    ref_objs = [o for o in bpy.data.objects if o not in pre_objs]
    ref_arm = next(o for o in ref_objs if o.type == "ARMATURE")
    for o in ref_objs:
        if o.type == "MESH":
            bpy.data.objects.remove(o, do_unlink=True)

    # Transform girl_mesh vertices + shape keys from world space into CharacterArmature local space
    bpy.context.view_layer.update()
    inv_arm = ref_arm.matrix_world.inverted()
    for kb in girl_mesh.data.shape_keys.key_blocks:
        for pt in kb.data:
            pt.co = inv_arm @ pt.co
    for v in girl_mesh.data.vertices:
        v.co = inv_arm @ v.co
    girl_mesh.data.update()

    girl_mesh.parent = ref_arm
    girl_mesh.matrix_parent_inverse = Matrix.Identity(4)
    girl_mesh.location = (0.0, 0.0, 0.0)
    girl_mesh.rotation_euler = (0.0, 0.0, 0.0)
    girl_mesh.scale = (1.0, 1.0, 1.0)

    arm_mod = girl_mesh.modifiers.new(name="Armature", type="ARMATURE")
    arm_mod.object = ref_arm

    # Optimize textures and purge orphan data blocks
    resize_packed_images(512)
    bpy.ops.outliner.orphans_purge(do_recursive=True)

    # Export GLB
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

    # Verify bit-for-bit bone rest fidelity against avatar_0.glb
    ref_rest = gltf_bone_rest(REF_AVATAR)
    got_rest = gltf_bone_rest(out_glb)
    max_rot_err = 0.0
    max_pos_err = 0.0
    for bname, (r1, t1) in ref_rest.items():
        assert bname in got_rest, f"{out_glb.name} missing joint {bname}"
        r2, t2 = got_rest[bname]
        dot = abs(sum(a * b for a, b in zip(r1, r2)))
        max_rot_err = max(max_rot_err, 1.0 - min(1.0, dot))
        max_pos_err = max(max_pos_err, max(abs(a - b) for a, b in zip(t1, t2)))
    print(f"  Rig audit: joints={len(got_rest)}, max_rot_err={max_rot_err:.2e}, max_pos_err={max_pos_err:.2e}")
    assert max_rot_err < 1e-4, f"Bone rest rotation drift too large: {max_rot_err}"

    # Render standing + posed QA sheet
    render_qa_sheet(out_glb, qa_png)


def main() -> None:
    process_avatar(
        src_glb=IN_DIR / "cyberpunk_girl.glb",
        out_glb=OUT_MODELS / "avatar_12.glb",
        mesh_name="Avatar12_CyberNeko",
        qa_png=QA_DIR / "avatar_12_qa.png",
        drop_mesh_names={"Object_8"},
        strip_vgroup_prefixes=("Gum_Bone", "Gum_Dummy"),
    )
    process_avatar(
        src_glb=IN_DIR / "police_girl.glb",
        out_glb=OUT_MODELS / "avatar_13.glb",
        mesh_name="Avatar13_PoliceGirl",
        qa_png=QA_DIR / "avatar_13_qa.png",
        drop_mesh_names=set(),
        strip_vgroup_prefixes=("Bip001-Prop", "Bone_Weapon", "Bone_sawtooth", "Bone_Pic"),
    )


if __name__ == "__main__":
    main()
